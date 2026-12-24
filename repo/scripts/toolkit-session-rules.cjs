'use strict';

// Which governed rules a chat was given, so it gets them with its first message and a Toolkit update
// during the chat reaches it. The failures it prevents: a chat whose session start came too late for the
// app worked its first turn without the rules, and a session start that moved Toolkit, or another chat's
// start that moved it mid-conversation, left the chat on the previous release's governed rules and
// stale-copy notes for the rest of the conversation (owner UAT, 20 November 2026).
//
// SessionRules keeps one small record per host session in user state: the key of the rules the chat
// was given (version and rules hash, toolkit-governance-gate.cjs governedRulesCopy). The governance
// hook is its only writer; an agent's edit of user state is refused by the tool gate. The record grants
// nothing: it decides only whether the rules text is given again, so a lost, forged or corrupt record
// at worst repeats or skips one refresh. refreshText words the refresh, and staleNotes reads the
// repository's stale-copy notes in a child process (this file run with --notes) with a hard timeout,
// since that read runs about a dozen git processes and the prompt hook must never hold a message.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { removeHeld } = require('./toolkit-held-remove.cjs');

const SCHEMA = 'toolkit-session-rules/v1';
const FOLDER = 'session-rules';
// Records past the newest KEEP are removed, and so is any older than KEEP_MS.
const KEEP = 200;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const KEY = /^[^\s:]{1,64}:[0-9a-f]{12}$/;
const NOTES_UNREAD = 'Repository notes: start a new chat to see them.';
const NOTES_NONE = 'Repository notes: none from this Toolkit copy.';

const validSession = id => typeof id === 'string' && id !== '' && id.length <= 256;
const versionOf = key => key.slice(0, key.lastIndexOf(':'));

class SessionRules {
  #folder; #now;

  // `directory` is the user-state folder (toolkit-user-state.cjs userStateDirectory).
  constructor({ directory, now = () => new Date() }) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('SessionRules needs an absolute user-state folder');
    this.#folder = path.join(directory, FOLDER);
    this.#now = now;
  }

  #file(sessionId) { return path.join(this.#folder, `${crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, 32)}.json`); }

  // The key this session was given, or null: none, unreadable, another schema or a malformed key.
  given(sessionId) {
    if (!validSession(sessionId)) return null;
    try {
      const record = JSON.parse(fs.readFileSync(this.#file(sessionId), 'utf8'));
      return record && record.schema === SCHEMA && typeof record.key === 'string' && KEY.test(record.key) ? record.key : null;
    } catch { return null; }
  }

  // Notes that this session now has the rules of `key`. Throws when it cannot be written.
  record(sessionId, key) {
    if (!validSession(sessionId) || typeof key !== 'string' || !KEY.test(key)) return false;
    fs.mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const file = this.#file(sessionId);
    const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.writeFileSync(temp, `${JSON.stringify({ schema: SCHEMA, key, at: this.#now().toISOString() })}\n`, { mode: 0o600 });
      fs.renameSync(temp, file);
    } finally { fs.rmSync(temp, { force: true }); }
    this.#prune();
    return true;
  }

  // This session has no rules to refresh (its start gave none). Best effort.
  forget(sessionId) {
    if (!validSession(sessionId)) return;
    try { fs.rmSync(this.#file(sessionId), { force: true }); } catch { /* a leftover record at worst repeats one refresh */ }
  }

  #prune() {
    let entries = [];
    try {
      entries = fs.readdirSync(this.#folder).filter(name => /^[0-9a-f]{32}\.json$/.test(name)).map(name => {
        const file = path.join(this.#folder, name);
        try { return { file, at: fs.statSync(file).mtimeMs }; } catch { return null; }
      }).filter(Boolean);
    } catch { return; }
    const oldest = this.#now().getTime() - KEEP_MS;
    entries.sort((a, b) => b.at - a.at);
    for (const [index, entry] of entries.entries()) {
      if (index >= KEEP || entry.at < oldest) { try { fs.rmSync(entry.file, { force: true }); } catch { /* removed next time */ } }
    }
  }
}

// The refresh text for a chat given the rules of key `given` that now runs `copy`
// (governedRulesCopy), with the repository's stale-copy `notes` (null when they could not be read;
// false when the session start gives none here either, while governed effects hold), or null when it
// does not fit in `room` bytes. The rules always come whole; the notes give way first. `unset` is the
// bridge's per-app count of setup rows a newer release added with no value here, said once per app.
function refreshText({ given, copy, notes, room, unset = {} }) {
  const from = versionOf(given);
  const what = notes === false ? 'the Toolkit-governed rules below replace' : 'the Toolkit-governed rules and repository notes below replace';
  const phrase = require('./toolkit-update-notice.cjs').unsetSettingsPhrase(unset);
  const head = `${from === copy.version
    ? `Toolkit's governed rules changed in this chat (Toolkit ${copy.version}): ${what} the ones given earlier in this chat.`
    : `Toolkit changed in this chat from ${from} to ${copy.version}: ${what} the ones given earlier in this chat.`}${phrase ? ` ${phrase}` : ''}`;
  const tails = notes === false ? [''] : [notes === null ? NOTES_UNREAD : notes.length ? notes.join('\n') : NOTES_NONE, NOTES_UNREAD];
  for (const tail of tails) {
    const text = `${head}\n\n${copy.text}${tail ? `\n\n${tail}` : ''}`;
    if (Buffer.byteLength(text, 'utf8') <= room) return text;
  }
  return null;
}

// The stale-copy notes of an ENABLED repository's `state`, read by this file's --notes run within
// `timeoutMs`: an array of lines, or null when the read failed, timed out or had no time. The child's
// temporary folder is its own and is removed afterwards, so a child stopped at the timeout leaves no
// snapshot folder behind in the system's temporary folder.
function staleNotes(state, registryOptions = {}, timeoutMs = 0) {
  if (!(timeoutMs >= 1000)) return null;
  let scratch = null;
  try {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-session-notes-'));
    const env = { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch };
    const run = spawnSync(process.execPath, [__filename, '--notes'], { input: JSON.stringify({ state, registryOptions }), encoding: 'utf8', timeout: Math.floor(timeoutMs), windowsHide: true, maxBuffer: 1024 * 1024, env });
    if (run.error || run.status !== 0) return null;
    const lines = JSON.parse(run.stdout).lines;
    return Array.isArray(lines) && lines.every(line => typeof line === 'string') ? lines : null;
  } catch { return null; } finally {
    // At most the wait rmSync's maxRetries 5 x 100 ms gave on Node 22, inside the hook's deadline. A file
    // still held then stays in the system's temporary folder: the hook never fails over it.
    if (scratch) { try { removeHeld(scratch, { timeoutMs: 1500 }); } catch { /* left in the system's temporary folder */ } }
  }
}

function notesMain(stdin = () => fs.readFileSync(0, 'utf8'), out = process.stdout) {
  const { state, registryOptions } = JSON.parse(stdin());
  out.write(`${JSON.stringify({ lines: require('./toolkit-governance-gate.cjs').staleCopyLines(state, registryOptions || {}) })}\n`);
  return 0;
}

if (require.main === module) {
  try { process.exitCode = process.argv.includes('--notes') ? notesMain() : 2; } catch { process.exitCode = 1; }
}

module.exports = Object.freeze({ SCHEMA, FOLDER, KEEP, KEEP_MS, NOTES_UNREAD, NOTES_NONE, SessionRules, refreshText, staleNotes });
