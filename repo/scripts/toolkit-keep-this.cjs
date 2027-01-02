'use strict';

// The "kept through compaction" block: a short list of facts a chat needs after its host compacts it,
// read from this computer's own Toolkit records, so the session start that follows a compaction can add
// them back word for word. The failure it prevents: a compaction's summary keeps what the model picks,
// and compacted controllers lost whole lane, owner-step and held-merge lists from context (measured on
// real transcripts: one compaction kept 5 of 28 issue and PR numbers), then answered status from the
// lossy summary.
//
// What it reads, in a repository whose GitHub governance is on (programme records bind):
// - this chat's job: the open gate-session record (`programme.cjs gate-session`) whose current host
//   session is this chat's, by hash; its pull request from the attention cache's builders list; and its
//   handover link from the merged binding's evidence store;
// - for a chat the owner started that is not a gate chat: the attention cache's lanes (in use, started tasks
//   with rows left, next picks), the live-lanes setting, owner steps, held landings, owed agent UATs and controller chores;
// - the open steps of a controller takeover, as something to settle only in the chat that claimed it
//   (toolkit-owed-check-takeover.cjs), and as one fact in another chat the owner started.
// Every fact is a number, a fixed kind word, a short commit or a link built from the binding: no free text
// from a record (an acknowledged finding's owner step is left out), so nothing a record holds can steer
// the model. The block says how old its oldest list is ("stale" past the cache's own refresh age), names
// any list the last refresh could not read, and names the command that reads live state.
//
// It never writes, starts a process or reads the network, and never blocks or delays anything. Every
// chat gets a block (owner, 4 Dec 2026: "every compact uses the summary thing"): a chat these records
// hold nothing for (a folder with no governed repository, governance off, no records, a chat started by
// another chat with no gate record) gets one line saying so, so it never reads its compaction summary as
// whole. A record that exists but cannot be read gives one line telling the chat to read live state.
// It fits the room it is given: lines are dropped lowest priority first, and nothing is cut mid-line.
// Harness-neutral (hook-scope library row): each host's session-start entry decides when to call it and
// passes this chat's host session and whether the owner started it.

const fs = require('node:fs');
const path = require('node:path');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

// The block's own cap, in bytes, within whatever room the host's session-start limit leaves.
const BLOCK_LIMIT = 2000;
// Items listed per line; the rest are counted.
const LIST_LIMIT = 12;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HOST_SESSION = /^[A-Za-z0-9._:-]{1,128}$/;
const SHA40 = /^[0-9a-f]{40}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const HANDOVER_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/blob\/[A-Za-z0-9%._~/-]+$/;
const URL_LIMIT = 300;
// Lines shown at or after this order are notes (unreadable, read live), not facts.
const FOOTER = 80;
const UNREADABLE ="Toolkit could not read this computer's records for this chat; read live state before acting.";
const NOTHING = "Kept through compaction (Toolkit): this computer's records hold nothing for this chat, so the compaction summary is all it keeps; read live state (git, its pull request, its task) before you answer status or act.";

const positive = value => Number.isSafeInteger(value) && value > 0;
const short = sha => (typeof sha === 'string' && SHA40.test(sha) ? sha.slice(0, 7) : null);
const bytes = text => Buffer.byteLength(text, 'utf8');

// "#12, #13 and 4 more", from already-rendered items.
function listed(items) {
  const shown = items.slice(0, LIST_LIMIT);
  const more = items.length - shown.length;
  return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

const gateOf = assignment => { const match = /^g([0-2])/i.exec(String(assignment)); return match ? `G${match[1]}` : null; };

class KeepThis {
  #governance; #cache; #settings; #store; #commands; #exists; #marks; #nowMs;

  // governance: { root(cwd), repository(root), state(root) }; cache: the attention-cache module's readers
  // (cacheFile, readCache, readGateSessions, readTakeover, gateSessionHash, STALE_MS, ageText); settings: { liveLanes };
  // store: { handoverUrl(root, issue) }; commands: { controller(), handover(issue) }; exists(file);
  // marks(repository): the landing steps under way here (LandingMarks read); nowMs(). Every one only reads.
  constructor({ governance, cache, settings, store, commands, exists, marks, nowMs = () => Date.now() }) {
    this.#governance = governance;
    this.#cache = cache;
    this.#settings = settings;
    this.#store = store;
    this.#commands = commands;
    this.#exists = exists;
    this.#marks = marks;
    this.#nowMs = nowMs;
  }

  // This computer's own readers. `registryOptions` is the Toolkit user-state override tests pass;
  // `home` the home folder the attention cache and command paths are read from; `liveLanes` the host's
  // reader of the live-lanes setting (toolkit-controller-settings.cjs liveLanes), passed in because that
  // module holds harness words a shared module may not load: a host that passes none shows lanes in use
  // with no cap figure.
  static local({ registryOptions = {}, home, liveLanes = null } = {}) {
    const scripts = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
    const cacheDeps = home ? { home } : {};
    const attention = require(path.join(scripts, 'programme-attention-cache.cjs'));
    const trigger = require(path.join(scripts, 'programme-refresh-trigger.cjs'));
    const userState = require('./toolkit-user-state.cjs');
    const commandOptions = home ? { userHome: home } : {};
    return new KeepThis({
      governance: {
        root: cwd => trigger.governedRoot(cwd),
        repository: root => {
          try { return String(JSON.parse(fs.readFileSync(path.join(root, '.github', 'toolkit-programme.json'), 'utf8').replace(/^﻿/, '')).repository || ''); } catch { return ''; }
        },
        state: root => require('./toolkit-governance-state.cjs').governanceState(root, registryOptions),
      },
      cache: {
        cacheFile: repository => attention.cacheFile(repository, cacheDeps),
        readCache: repository => attention.readCache(repository, cacheDeps),
        readGateSessions: repository => attention.readGateSessions(repository, cacheDeps),
        readTakeover: repository => attention.readTakeover(repository, cacheDeps),
        gateSessionHash: attention.gateSessionHash,
        STALE_MS: attention.STALE_MS,
        ageText: attention.ageText,
      },
      settings: { liveLanes: query => (typeof liveLanes === 'function' ? liveLanes({ ...query, registryOptions }) : null) },
      store: {
        handoverUrl: (root, issue) => {
          const binding = require('./toolkit-store.cjs').mergedStoreBinding(root, { stateOptions: registryOptions });
          return binding.ok ? require(path.join(scripts, 'programme-handover.cjs')).handoverUrl(binding.store, issue) : null;
        },
      },
      commands: {
        controller: () => `node ${quotedPath(userState.managedScript('toolkit-controller-check.cjs', commandOptions))}`,
        attention: () => userState.programmeCommand('attention', commandOptions),
        steps: () => userState.programmeCommand('takeover-steps', commandOptions),
        handover: issue => userState.programmeCommand(`handover --issue ${issue}`, commandOptions),
      },
      // Anything at the path (a folder included) is a record that is there but cannot be read.
      exists: file => { try { fs.lstatSync(file); return true; } catch { return false; } },
      marks: repository => new (require(path.join(scripts, 'programme-landing-marks.cjs')).LandingMarks)(registryOptions, repository, Date.now).read(),
    });
  }

  // The block for the chat at `cwd` (any folder, or none), at most `limit` bytes; '' only when not even
  // one line fits. `hostSession` is this chat's host session id (or null), `ownerStarted` a boolean or a
  // function asked only when the controller part could show; `claims` gives the takeovers this chat ran
  // (scanTranscript's), and a host that cannot say passes none. Never throws.
  text({ cwd, hostSession = null, ownerStarted = false, claims = () => [], limit = BLOCK_LIMIT } = {}) {
    const room = Math.min(BLOCK_LIMIT, Number.isFinite(limit) ? limit : 0);
    if (room <= 0) return '';
    const one = line => (bytes(line) <= room ? line : '');
    try {
      const root = typeof cwd === 'string' && cwd ? this.#governance.root(cwd) : null;
      if (!root) return one(NOTHING);
      const repository = this.#governance.repository(root);
      if (!REPO.test(repository)) return one(NOTHING);
      const state = this.#governance.state(root);
      if (!state || state.state !== 'ENABLED' || state.programme_records_bind !== true) return one(NOTHING);
      return this.#block({ root, repository, state, hostSession, ownerStarted, claims, room });
    } catch {
      return one(UNREADABLE);
    }
  }

  #block({ root, repository, state, hostSession, ownerStarted, claims, room }) {
    const cacheFile = this.#cache.cacheFile(repository);
    const cache = this.#cache.readCache(repository);
    const cacheUnreadable = Boolean(cacheFile && !cache && this.#exists(cacheFile));
    const records = this.#cache.readGateSessions(repository);
    const own = typeof hostSession === 'string' && HOST_SESSION.test(hostSession) ? this.#cache.gateSessionHash(hostSession) : null;
    let owner = null;
    const ownerChat = () => { if (owner === null) owner = typeof ownerStarted === 'function' ? ownerStarted() === true : ownerStarted === true; return owner; };
    // rank: priority, the lowest rank kept first when the room is short (the header already says to read
    // live, so the line naming the commands is the first dropped); order: where the line shows.
    const items = [];
    const job = own ? this.#job({ root, own, records: records || [], cache }) : null;
    if (job) {
      items.push({ rank: 1, order: 10, text: job.line });
      items.push({ rank: 9, order: 90, text: `- Read live: ${this.#commands.handover(job.issue)} (this task's handover, from its programme state).` });
    } else if (cache && ownerChat()) {
      items.push(...this.#controller({ repository, state, cache, records }));
      if (items.length) items.push({ rank: 9, order: 90, text: `- Read live: ${this.#commands.controller()} (lanes, owner steps and landings) and ${this.#commands.attention()} (findings).` });
    }
    const steps = job ? null : require('./toolkit-owed-check-takeover.cjs').keptLine(claims(), this.#cache.readTakeover(repository), ownerChat, this.#commands.steps());
    if (steps) items.push({ rank: 0, order: 5, text: steps });
    // A record this chat would have read that exists but cannot be read: one line, never a guess.
    const unreadable = records === null || (cacheUnreadable && (job !== null || ownerChat()));
    if (unreadable && !items.length) return bytes(UNREADABLE) <= room ? UNREADABLE : '';
    if (unreadable) items.push({ rank: 2, order: 80, text: `- ${UNREADABLE}` });
    // Nothing kept for this chat is said, never left silent; facts with no room give nothing at all, since
    // "nothing kept" would then be false.
    if (!items.length) return bytes(NOTHING) <= room ? NOTHING : '';
    return fit(this.#header(cache, job), items, room);
  }

  // The block's age is the oldest of the cache's read times: an ack or dispose rewrites as_of but keeps
  // the lists it did not read, each with its own older read time.
  #header(cache, job) {
    const times = cache ? [cache.as_of, cache.owner_steps_as_of, cache.lanes_as_of, cache.agent_uats_as_of].filter(value => typeof value === 'string').map(Date.parse).filter(Number.isFinite) : [];
    const at = times.length ? Math.min(...times) : job ? Date.parse(job.at) : NaN;
    if (!Number.isFinite(at)) return "Kept through compaction (Toolkit, from this computer's records; read live before you answer status or act):";
    const age = Math.max(0, this.#nowMs() - at);
    const stale = cache && age > this.#cache.STALE_MS ? ', stale' : '';
    return `Kept through compaction (Toolkit, from this computer's records as of ${this.#cache.ageText(age)} ago${stale}; read live before you answer status or act):`;
  }

  // This chat's gate job: its open record's current session, else its builders entry alone.
  #job({ root, own, records, cache }) {
    const record = records.find(entry => !entry.closed && entry.sessions[entry.sessions.length - 1] === own);
    const builders = Array.isArray(cache?.builders) ? cache.builders.filter(entry => entry.builder === own) : [];
    const issue = record ? record.issue : builders.length === 1 ? builders[0].issue : null;
    if (!positive(issue)) return null;
    const build = builders.find(entry => entry.issue === issue);
    const gate = record ? gateOf(record.assignment) : null;
    const parts = [`- This chat: ${gate || (record ? 'gate' : 'builder')} on #${issue}`];
    if (record) parts[0] += ` (assignment ${record.assignment})`;
    if (build && positive(build.pr)) parts.push(`PR #${build.pr}`);
    let url = null;
    try { url = this.#store.handoverUrl(root, issue); } catch { url = null; }
    if (typeof url === 'string' && url.length <= URL_LIMIT && HANDOVER_URL.test(url)) parts.push(`handover ${url}`);
    return { issue, at: record ? record.at : null, line: `${parts.join(', ')}.` };
  }

  #controller({ repository, state, cache, records }) {
    const items = [];
    const lanes = cache.lanes;
    if (lanes) {
      let live = null;
      try { live = this.#settings.liveLanes({ repositoryId: state.repository_id, repository }); } catch { live = null; }
      // Counted as the turn end counts them (lanesNow): not known where a fact is missing or a landing note does not read. Gate records that do not read are said below.
      const marks = this.#marks(repository), now = marks.unread ? null : require('./toolkit-owed-landing-items.cjs').lanesNow({ cache, landing: {}, live: 0, here: { marks, recorded: records } });
      const parts = [now ? `${now.inUse} in use${positive(live) ? ` of ${live} live` : ''}` : 'how many are in use is not known here'];
      if (Array.isArray(lanes.held) && lanes.held.length) parts.push(`started tasks with rows left ${listed(lanes.held.map(issue => `#${issue}`))}`);
      if (lanes.picks.length) parts.push(`next picks ${listed(lanes.picks.map(pick => `#${pick.issue}${positive(pick.pr) ? ` (${pick.group === 0 ? 'land ' : ''}PR #${pick.pr})` : ''}`))}`);
      items.push({ rank: 4, order: 20, text: `- Lanes: ${parts.join('; ')}.` });
    }
    if (Array.isArray(cache.owner_steps) && cache.owner_steps.length) {
      const kind = step => (step.merge ? 'merge OK' : { decision: 'decision', uat: 'UAT', close_ok: 'close OK' }[step.kind] || 'step');
      const detail = step => {
        const sha = short(step.at_head);
        const pr = positive(step.pr) ? `PR #${step.pr}${sha ? ` at ${sha}` : ''}` : null;
        const needs = step.kind === 'uat' && typeof step.needs === 'string' && VERSION.test(step.needs) ? `needs ${step.needs}` : null;
        const extra = [pr, needs].filter(Boolean).join(', ');
        return `#${step.issue} ${kind(step)}${extra ? ` (${extra})` : ''}`;
      };
      items.push({ rank: 5, order: 21, text: `- Waiting on the owner: ${listed(cache.owner_steps.map(detail))}.` });
    }
    if (Array.isArray(cache.held_landings) && cache.held_landings.length) {
      items.push({ rank: 6, order: 22, text: `- Landings held on purpose: ${listed(cache.held_landings.map(entry => `PR #${entry.pr} at ${short(entry.head)}`))}.` });
    }
    if (Array.isArray(cache.agent_uats) && cache.agent_uats.length) {
      items.push({ rank: 7, order: 23, text: `- Agent UATs owed, not started: ${listed(cache.agent_uats.map(entry => `#${entry.issue}${positive(entry.pr) ? ` (PR #${entry.pr} at ${short(entry.at_head)})` : ` at ${short(entry.at_head)}`}`))}.` });
    }
    if (lanes && lanes.chores && lanes.chores.count > 0) {
      items.push({ rank: 8, order: 24, text: `- Controller chores: ${lanes.chores.count}${lanes.chores.items.length ? ` (${listed(lanes.chores.items.map(entry => `#${entry.issue} ${entry.kind}`))})` : ''}.` });
    }
    // A list the last refresh could not read (its child tasks unreadable, say) is named, so a missing
    // line never reads as "none". NOT_RECORDED is an older Toolkit's cache with no such list at all.
    const unread = [['lanes', 'lanes'], ['owner_steps', 'owner steps'], ['agent_uats', 'agent UATs']]
      .filter(([key]) => cache[key] === null && typeof cache[`${key}_unknown`] === 'string' && cache[`${key}_unknown`] !== 'NOT_RECORDED')
      .map(([, name]) => name);
    if (unread.length) {
      const names = unread.length > 1 ? `${unread.slice(0, -1).join(', ')} and ${unread[unread.length - 1]}` : unread[0];
      items.push({ rank: 3, order: 25, text: `- Not read in the last refresh: ${names}; read them live.` });
    }
    return items;
  }
}

// The header and the items in priority order (lowest rank first) up to the first that does not fit in
// `room` bytes, so a lower one never stays while a higher one goes; shown in their own order. '' when
// not even the header and one fact (a job or controller line) fit.
function fit(header, items, room) {
  let used = bytes(header);
  const kept = [];
  for (const item of [...items].sort((a, b) => a.rank - b.rank)) {
    const cost = bytes(item.text) + 1;
    if (used + cost > room) break;
    used += cost;
    kept.push(item);
  }
  return kept.some(item => item.order < FOOTER) ? [header, ...kept.sort((a, b) => a.order - b.order).map(item => item.text)].join('\n') : '';
}

module.exports = Object.freeze({ BLOCK_LIMIT, LIST_LIMIT, UNREADABLE, NOTHING, KeepThis });
