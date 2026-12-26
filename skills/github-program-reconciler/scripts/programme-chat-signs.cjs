'use strict';

// What this computer sees of a gate's chat (#1808 row 258): when it last did something, or why it stopped. A pass on
// the controller's computer reads it for each live gate and keeps it on the gate session entry (programme-state.cjs
// validateGateSessions), so every reader of the state, the cloud sweep included, calls a chat quiet by the same facts.
//
// The failures it prevents: a checkpoint is written only as a turn ends, so a builder in one turn of over three hours
// read as quiet while it worked; and a chat stopped at a usage limit, one that handed over, one that asked the owner
// and one parked for its go-ahead read as quiet though each stopped for a known reason.
//
// Each host's adapter reads its own app's chats: `repo/scripts/toolkit-<host>-chat-signs.cjs`, found by that name, gives
// `HOST` (the gate session's host) and `Chats`, whose `of({ session, role })` is { seen } (milliseconds), { stopped } or
// null, and whose `reach(session)` says whether this session's app can open that chat, for a takeover. A host with no adapter
// gets no sign, so the recorded checkpoints decide.

const fs = require('node:fs');
const path = require('node:path');
const { QUIET_HOURS } = require('./programme-quiet.cjs');

const REPO_SCRIPTS = path.join(__dirname, '..', '..', '..', 'repo', 'scripts');
const ADAPTER = /^toolkit-[a-z]+-chat-signs\.cjs$/;
// A sign is written only this long after the last recorded one, so a chat at work costs one state write an hour. Once the
// recorded one is that close to the quiet limit every newer one is written, so no row says quiet early or gives an older time.
const SEEN_STEP_MS = 60 * 60 * 1000;
const EXACT_FROM_MS = QUIET_HOURS * 60 * 60 * 1000 - SEEN_STEP_MS;

const timeOf = value => Date.parse(String(value ?? ''));
const isoOf = ms => new Date(ms).toISOString();

class ChatSigns {
  #ready; #hosts; #now;
  #read = new Map();
  // `ready`: { seen, stopped }, whether every Toolkit copy the repository allows reads each key (programme-readers.cjs).
  // `now`: the pass's clock, in milliseconds.
  constructor({ env, deps, ready, now = () => deps?.nowMs ?? Date.now() }) {
    this.#ready = ready;
    this.#now = now;
    this.#hosts = new Map(fs.readdirSync(REPO_SCRIPTS).filter(name => ADAPTER.test(name)).map(name => {
      const { HOST, Chats } = require(path.join(REPO_SCRIPTS, name));
      return [HOST, new Chats({ env, deps })];
    }));
  }

  // A task's document with this computer's signs on its live gates' open sessions; the same object when none is new.
  note(doc) {
    const sessions = doc?.private?.gate_sessions;
    if (!this.#ready.seen || !Array.isArray(sessions)) return doc;
    const live = new Set(require('./programme-state.cjs').jobsOf(doc).live().filter(({ doc: view }) => ['ASSIGNED', 'ACTIVE'].includes(view.gate.state)).map(({ doc: view }) => view.gate.assignment?.id));
    const next = sessions.map(entry => (this.#hosts.has(entry.host) && entry.session && !entry.closed_at && live.has(entry.assignment) ? this.#noted(entry) : entry));
    return next.every((entry, index) => entry === sessions[index]) ? doc : { ...doc, private: { ...doc.private, gate_sessions: next } };
  }

  #noted(entry) {
    const sign = this.of(entry);
    if (!sign) return entry;
    if (sign.stopped) return !this.#ready.stopped || JSON.stringify(sign.stopped) === JSON.stringify(entry.stopped) ? entry : { ...entry, stopped: sign.stopped };
    const { stopped, ...rest } = entry;
    const recorded = Math.max(...[entry.seen_at, entry.at].map(timeOf).filter(Number.isFinite));
    const due = sign.seen - recorded >= SEEN_STEP_MS || (sign.seen > recorded && this.#now() - recorded >= EXACT_FROM_MS);
    const seen = due ? { ...rest, seen_at: isoOf(sign.seen) } : rest;
    return stopped || seen !== rest ? seen : entry;
  }

  // Whether this session's app can open the chat of one gate session entry: { open, folder }, `folder` where it worked or
  // null; null where its host's adapter cannot say, which is never "gone".
  reach({ host, session }) { return this.#hosts.get(host)?.reach?.(session) ?? null; }

  // What the chat of one gate session entry shows, read once.
  of(entry) {
    if (!this.#read.has(entry.session)) this.#read.set(entry.session, this.#hosts.get(entry.host).of(entry));
    return this.#read.get(entry.session);
  }
}

// The reader of this computer's gate chats a pass uses, or null where no gate chat runs: the
// cloud sweep, a rehearsal, or a test that brings its own GitHub without naming the chats' home (`deps.chats`).
function chatSignsOf(binding, cloud, deps) {
  if (cloud || deps.rehearsal || (deps.originUrl && !deps.chats)) return null;
  const { CHAT_STOP_READERS_SINCE, readersReady } = require('./programme-readers.cjs');
  return new ChatSigns({ ...(deps.chats || { env: deps.environment || process.env }), ready: { seen: readersReady(binding), stopped: readersReady(binding, CHAT_STOP_READERS_SINCE) },
    ...(deps.now ? { now: () => timeOf(deps.now()) } : {}) });
}

module.exports = Object.freeze({ ChatSigns, SEEN_STEP_MS, chatSignsOf });
