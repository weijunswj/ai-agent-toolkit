'use strict';

// The live GitHub reads of the turn-end owed check (toolkit-owed-check-hook.cjs): the landing read, the
// transports every live read of one turn end uses (a deadline each, never a write), and why a read failed.
// Each returns its findings or a note; none stops a turn by failing.

const fs = require('node:fs');
const path = require('node:path');
const { oneLine } = require('./toolkit-owed-landing-items.cjs');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const BINDING_FILE = path.join('.github', 'toolkit-programme.json');
// The one deadline the unblock read and the parent re-check share.
const PARENT_DEADLINE_MS = 8000;

// The live landing read at a controller's turn end (#1430): a ready pull request left waiting against
// the landing rule (programme-state.cjs landingDue: LAND_DUE with main free, TRAIN_BOARD_DUE while a
// landing is in flight) is listed at this same turn end, not when the attention cache next refreshes
// (up to an hour later). It reads GitHub with gh: the open list, then one batched boarding read that also
// names our own login, all within LANDING_DEADLINE_MS (about 1 to 5 seconds as a rule). Any failure,
// timeout or unreadable programme file is one note, never a stop; a GitHub failure's note (`failed`) names
// its cause and reaches the owner only after LIVE_FAILS_SHOWN turn ends in a row. Where governance reads are
// switched off (a test run) it reads nothing unless a transport is given. A ready pull request held on purpose (its LAND_DUE or
// TRAIN_BOARD_DUE disposed with the reason, at that head) is left out: the attention cache lists those
// (`held_landings`), so the dispose quiets it here too until the head moves. It also hands back each
// open pull request's verdict at its head (FIX_DUE).
const LANDING_DEADLINE_MS = 8000;
// The merged programme file, validated (throws when it cannot be read or is not valid).
function validBinding(root, state) {
  return state.validateBinding(JSON.parse(fs.readFileSync(path.join(root, BINDING_FILE), 'utf8').replace(/^\uFEFF/, '')));
}
// How a live read's last gh call ended, so its note can say why the read failed: the failures it prevents
// telling apart are a timeout and a GitHub error, both `GH_FAILED` before (#1808: 6 such notes in one
// repository in 3 days, with nothing to say which). A thrown error follows the last call, so that call is
// its cause: ran out of time, an HTTP status that is no success, gh not signed in, no answer at all, else the
// error's own code. The message is never shown.
class LiveRead {
  #last = null;
  #limitMs;
  constructor(limitMs) { this.#limitMs = limitMs; }
  // `transport` with each request's outcome kept.
  watch(transport) {
    const keep = (method, apiPath, body, options) => {
      this.#last = null;
      try {
        const response = transport.request(method, apiPath, body, options);
        this.#last = { status: response?.status };
        return response;
      } catch (error) { this.#last = { error }; throw error; }
    };
    return new Proxy(transport, { get: (target, key) => (key === 'request' ? keep : target[key]) });
  }
  why(error) {
    const { status, error: thrown } = this.#last || {};
    if (thrown?.details?.timed_out) return `timed out: its gh calls share ${this.#limitMs / 1000} seconds`;
    if (Number.isInteger(status) && (status < 200 || status > 299)) return `GitHub answered HTTP ${status}`;
    if (error?.code === 'GH_AUTH') return 'gh is not signed in';
    if (thrown) return `gh gave no answer (${oneLine(thrown.code || 'unreadable', 40)})`;
    return oneLine(error?.code || 'unreadable', 40);
  }
}

function landingRead({ root, repository, env, deps }) {
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return { read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, note: null };
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  let binding;
  try { binding = validBinding(root, state); }
  catch { return { read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, note: 'the programme file could not be read, so ready pull requests left waiting were not checked' }; }
  const live = new LiveRead(LANDING_DEADLINE_MS);
  const unread = failed => ({ read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, note: null, failed });
  try {
    const transport = live.watch(deps.landingTransport || deadlineTransport(state, LANDING_DEADLINE_MS));
    // The train finder's carry reader on the same deadline: a moved head whose commits GitHub cuts short needs a review.
    const reading = require(path.join(SCRIPTS, 'programme-owner-steps.cjs')).carryReader({ transport, repository });
    // Why a moved head's check got no answer, kept as it fails, since the reads after it may succeed: such a head
    // is said as unread, never as owing a review (movedHeads).
    const unchecked = new Map();
    const carries = (from, to) => {
      const answer = reading(from, to);
      if (reading.resolution(from, to).unread && !unchecked.has(to)) unchecked.set(to, live.why());
      return answer;
    };
    // The open list once, for the landing rule and the free build slot count (slotsHere) alike.
    const reader = new state.ProgrammeGraphReader({ transport, repository });
    const open = reader.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN');
    // First, so its boarding read also names our login: ownAccount then needs no call of its own.
    const due = state.landingDue({ reader, binding, now: new Date(deps.nowMs ?? Date.now()).toISOString(), open, carries });
    // Only our own account's pull requests are judged (own-account.cjs). With our login unread this is a
    // failed read, as the sweep's ACCOUNT_UNREAD is: the cache's landing findings still stop the turn.
    const account = reader.ownAccount();
    if (!account.known) return unread(`your GitHub login could not be read (${oneLine(account.reason, 80)}), so ready pull requests left waiting were not checked here`);
    // Main red at its head (the same read MAIN_RED comes from): the landing step says to fix main first.
    const red = due.main_red && !due.main_red.unread && typeof due.main_red.head === 'string' ? due.main_red.head.slice(0, 7) : null;
    // The landing in flight ('train #N', main's required checks or one landing alone), null with none: the
    // wind-down's quiet point waits for none (toolkit-owed-check-wind-down.cjs).
    return { read: true, note: null, open, account, inflight: typeof due.inflight === 'string' ? due.inflight : null, verdicts: Array.isArray(due.verdicts) ? due.verdicts : [], ownerWait: Array.isArray(due.owner_wait) ? due.owner_wait.map(entry => entry.number) : [],
      moved: (Array.isArray(due.moved) ? due.moved : []).map(entry => (unchecked.has(entry.head) ? { ...entry, unread: unchecked.get(entry.head) } : entry)), items: due.ready.map(entry => ({ key: `landing:${entry.code}:${entry.number}:${entry.head}`, section: 'landing',
        restates: `${entry.code}:${entry.number}`, pr: entry.number, head: entry.head, ...(red ? { red } : {}), text: `${entry.code} on PR #${entry.number}: ${oneLine(entry.detail, 200)}` })) };
  } catch (error) {
    return unread(`the live read of the open pull requests did not finish (${live.why(error)}), so ready pull requests left waiting were not checked here`);
  }
}

// A gh transport whose calls all end by one deadline from now.
function deadlineTransport(state, budgetMs) {
  const { spawnSync } = require('node:child_process');
  const deadline = Date.now() + budgetMs;
  const run = (command, args, options) => {
    const left = deadline - Date.now();
    if (left <= 0) return { error: Object.assign(new Error('the read deadline passed'), { code: 'ETIMEDOUT' }) };
    return spawnSync(command, args, { ...options, timeout: Math.max(1, Math.min(options.timeout || left, left)) });
  };
  return new state.GitHubTransport({ ghPath: state.resolveExecutable('gh'), timeoutMs: budgetMs, run });
}

// The gh deadlines one turn end spends on live reads, each started once: the landing read's, and the one
// the unblock read and the parent re-check share (G2 L3 on PR 1733: each had its own, so a turn end could
// spend 24 seconds of the hook's 30 on live reads). A test pins their total under the hook's timeout.
const LIVE_READ_DEADLINES_MS = Object.freeze({ landing: LANDING_DEADLINE_MS, recheck: PARENT_DEADLINE_MS });
const recheckTransports = new WeakMap();
// The gh transport the unblock read and the parent re-check share for this turn end (`deps` is one per
// run): one deadline for both. A given transport (a test) is used as it is.
function recheckTransport(state, deps) {
  if (deps.landingTransport) return deps.landingTransport;
  if (!recheckTransports.has(deps)) recheckTransports.set(deps, deadlineTransport(state, PARENT_DEADLINE_MS));
  return recheckTransports.get(deps);
}

// The re-check's transport refuses every call that could write before it is sent: a store whose read
// heals itself (a branch-store binding recomputing its checkpoint or restoring its branch) gives the note
// instead of writing from a turn-end hook (G2 L2 on PR 1729). GraphQL queries pass; mutations do not.
function readOnlyTransport(transport) {
  const refuse = what => Object.assign(new Error(`the turn-end re-check never writes (${what})`), { readOnly: true });
  const mutation = query => /^\s*mutation\b/.test(String(query || ''));
  return new Proxy(transport, {
    get(target, key) {
      if (key === 'request') {
        return (method, apiPath, body, options) => {
          const read = method === 'GET' || (method === 'POST' && apiPath === 'graphql' && !mutation(body?.query));
          if (!read) throw refuse(`${method} ${apiPath}`);
          return target.request(method, apiPath, body, options);
        };
      }
      if (key === 'graphql') {
        return (query, variables) => {
          if (mutation(query)) throw refuse('a GraphQL mutation');
          return target.graphql(query, variables);
        };
      }
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

module.exports = Object.freeze({ LIVE_READ_DEADLINES_MS, LiveRead, PARENT_DEADLINE_MS, landingRead, readOnlyTransport, recheckTransport, validBinding });
