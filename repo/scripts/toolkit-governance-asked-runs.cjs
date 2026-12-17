'use strict';

// The runs that were asked the governance question, kept in private operational state: per
// repository, the sessions that were asked (the newest few) with each one's session and repository
// marks, and whether the reply window is still open (the user's next own message after the question
// may be their reply). Being asked decides nothing and holds nothing; a new session, or the same one
// resumed, is asked again. A missing, unreadable or damaged file counts as not asked, so the question
// is put again, and the next ask replaces it. The file keeps its earlier name: an earlier version
// wrote the runs that answered "later" there, which is the same state.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { sayOnce } = require('./toolkit-message-sender.cjs');

const NOT_NOW_BASENAME = 'governance-not-now.v1.json';
const NOT_NOW_SCHEMA = 'toolkit.governance-not-now.v1';
const MAX_ASKED_SESSIONS = 8;
// A session or repository mark (toolkit-governance-gate.cjs SessionEpochs).
const EPOCH = /^[0-9a-f]{32}$/;

class AskedRuns {
  #file; #now;

  // `folder` is the user's Toolkit state folder (toolkit-user-state.cjs userStateDirectory).
  constructor({ folder, now = () => new Date() }) {
    this.#file = path.join(folder, NOT_NOW_BASENAME);
    this.#now = now;
  }

  #read() {
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(this.#file, 'utf8')); } catch { parsed = null; }
    const usable = parsed && parsed.schema === NOT_NOW_SCHEMA && parsed.repositories && typeof parsed.repositories === 'object' && !Array.isArray(parsed.repositories);
    return usable ? parsed : { schema: NOT_NOW_SCHEMA, repositories: {} };
  }

  // { sessionId: at } for one repository; an entry an earlier version wrote holds one session_id.
  static #sessions(entry) {
    if (!entry || typeof entry !== 'object') return {};
    const sessions = entry.sessions && typeof entry.sessions === 'object' && !Array.isArray(entry.sessions) ? { ...entry.sessions } : {};
    if (typeof entry.session_id === 'string' && entry.session_id !== '' && !(entry.session_id in sessions)) sessions[entry.session_id] = String(entry.at || '');
    return sessions;
  }

  static #map(entry, field) {
    return entry && entry[field] && typeof entry[field] === 'object' && !Array.isArray(entry[field]) ? entry[field] : {};
  }

  // Only the run that was asked (the same session mark); an entry without a mark never counts.
  has(repositoryId, sessionId, epoch) {
    if (!repositoryId || typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch))) return false;
    const entry = this.#read().repositories[repositoryId];
    return Object.hasOwn(AskedRuns.#sessions(entry), sessionId) && AskedRuns.#map(entry, 'epochs')[sessionId] === epoch;
  }

  // Whether this run of the session was asked in any repository, so the full answer still decides there.
  anyFor(sessionId, epoch) {
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch))) return false;
    return Object.values(this.#read().repositories).some(entry => Object.hasOwn(AskedRuns.#sessions(entry), sessionId) && AskedRuns.#map(entry, 'epochs')[sessionId] === epoch);
  }

  // Whether this run has its reply window open in any repository.
  windowFor(sessionId, epoch) {
    if (typeof sessionId !== 'string' || sessionId === '' || !EPOCH.test(String(epoch))) return false;
    return Object.values(this.#read().repositories).some(entry => AskedRuns.#map(entry, 'epochs')[sessionId] === epoch && AskedRuns.#map(entry, 'reply_windows')[sessionId] === true);
  }

  // The repository mark when the run was asked, or null.
  repositoryMark(repositoryId, sessionId) {
    const value = AskedRuns.#map(this.#read().repositories[repositoryId], 'repository_marks')[sessionId];
    return EPOCH.test(String(value)) ? value : null;
  }

  // When the run was asked. A Projects reply must be newer than this to count.
  answeredAt(repositoryId, sessionId) {
    return Date.parse(AskedRuns.#sessions(this.#read().repositories[repositoryId])[sessionId]);
  }

  // Clears what an asked run carries for a session (in any repository, as on a resume) or a
  // repository whose old mark could not be replaced (the full answer after it is asked again), as a
  // new mark would (SessionEpochs.start).
  forget({ session = null, repository = null } = {}) {
    const data = this.#read();
    let changed = false;
    for (const [id, entry] of Object.entries(data.repositories)) {
      const epochs = AskedRuns.#map(entry, 'epochs'), repositoryMarks = AskedRuns.#map(entry, 'repository_marks');
      if (id === repository) for (const key of Object.keys(repositoryMarks)) { delete repositoryMarks[key]; changed = true; }
      if (session !== null && Object.hasOwn(epochs, session)) { delete epochs[session]; changed = true; }
    }
    if (changed) this.#save(data);
  }

  #save(data) {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.writeFileSync(temp, `${JSON.stringify(data)}\n`, { mode: 0o600 });
      fs.renameSync(temp, this.#file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  // Whether the reply window of this asked run is open: its next own message may be the reply.
  window(repositoryId, sessionId) {
    return AskedRuns.#map(this.#read().repositories[repositoryId], 'reply_windows')[sessionId] === true;
  }

  // Closes the reply window; the run stays asked.
  closeWindow(repositoryId, sessionId) {
    const data = this.#read();
    const windows = AskedRuns.#map(data.repositories[repositoryId], 'reply_windows');
    if (windows[sessionId] !== true) return;
    delete windows[sessionId];
    this.#save(data);
  }

  // Opens it again for a run that is still asked: the reply that closed it was not the owner's own.
  openWindow(repositoryId, sessionId) {
    const data = this.#read();
    const entry = data.repositories[repositoryId];
    if (!Object.hasOwn(AskedRuns.#sessions(entry), sessionId)) return;
    entry.reply_windows = { ...AskedRuns.#map(entry, 'reply_windows'), [sessionId]: true };
    this.#save(data);
  }

  // Whether the agent is still to be told `why` the reply `sender` points at did not count: each reason is said
  // once per question, and once more to a message that reads like an answer (`answers`).
  tell(repositoryId, sessionId, why, sender = null, answers = false) {
    const data = this.#read();
    const entry = data.repositories[repositoryId];
    if (!entry) return true;
    const said = sayOnce(AskedRuns.#map(entry, 'told')[sessionId], why, sender, this.#now().getTime(), answers);
    entry.told = { ...AskedRuns.#map(entry, 'told'), [sessionId]: said.told };
    this.#save(data);
    return said.first;
  }

  // marks is { session, repository } of the run that was asked; without marks the session is removed.
  // window opens the reply window for the run's next own message.
  set(repositoryId, sessionId, marks = null, { window = false } = {}) {
    const data = this.#read();
    const entry = data.repositories[repositoryId];
    const sessions = { ...AskedRuns.#sessions(entry) };
    if (marks) sessions[sessionId] = this.#now().toISOString(); else delete sessions[sessionId];
    const newest = Object.entries(sessions).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, MAX_ASKED_SESSIONS);
    const epochs = { ...AskedRuns.#map(entry, 'epochs'), [sessionId]: marks && marks.session };
    const repositoryMarks = { ...AskedRuns.#map(entry, 'repository_marks'), [sessionId]: marks && marks.repository };
    const keep = values => Object.fromEntries(newest.map(([id]) => [id, values[id]]).filter(([, value]) => EPOCH.test(String(value))));
    const windows = { ...AskedRuns.#map(entry, 'reply_windows') };
    if (marks && window) windows[sessionId] = true; else delete windows[sessionId];
    const open = Object.fromEntries(newest.map(([id]) => [id, windows[id]]).filter(([, value]) => value === true));
    const told = Object.fromEntries(newest.filter(([id]) => id !== sessionId && Object.hasOwn(AskedRuns.#map(entry, 'told'), id)).map(([id]) => [id, entry.told[id]]));
    data.repositories[repositoryId] = { sessions: Object.fromEntries(newest), epochs: keep(epochs), repository_marks: keep(repositoryMarks), reply_windows: open, told };
    this.#save(data);
  }
}

module.exports = Object.freeze({ AskedRuns, EPOCH, NOT_NOW_BASENAME });
