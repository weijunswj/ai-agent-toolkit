'use strict';

// Owns the retirement of the one Claude Code user setting Toolkit used to write for subagent nesting:
// `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = "1"` in the Claude Code user settings file. Toolkit no longer
// sets it (owner decision on #1466): subagents nest within Claude Code's own limit, and the agent hook holds
// each launch to the cost rule. Toolkit recorded, per settings file, that it wrote the value; turning it off
// removes the key only while it still holds that recorded value for that same settings file. A value the
// owner set by hand is never changed or removed, and unreadable settings are held.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HostJsonConfigWrite } = require('./host-json-config-write.cjs');
const { canonicalPath } = require('./toolkit-canonical-path.cjs');
const { RECORD, ToolkitRecordFile, recordTrouble, unread } = require('./toolkit-record-file.cjs');

const SETTING = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH';
// https://code.claude.com/docs/en/sub-agents#let-subagents-spawn-their-own-subagents
// (2026-10-23) documents 1 as disabling nested subagents.
const ONE_LAYER = '1';
// Record v2 sits in the control root: { schema, entries: { "<canonical settings path>": { settings_path, value, created_env, created_file } } }.
const RECORD_SCHEMA = 'ai-agent-toolkit.claude-subagent-depth.v2';
const STATES = Object.freeze({ TOOLKIT: 'toolkit-one-layer', OWNER: 'owner-value', DEFAULT: 'claude-default', UNREADABLE: 'unreadable' });
// Two setup runs at once could each read the record and lose the other's entry, so apply holds a
// lock file beside the record. A lock older than this is left over from a run that died.
const LOCK_STALE_MS = 60 * 1000;
const LOCK_WAIT_MS = 5 * 1000;

// Pure helpers over the record's entries; the class decides when they are written.
function entryOf(entries, key) { return Object.hasOwn(entries, key) ? entries[key] : undefined; }
function withoutEntry(entries, key) {
  const rest = { ...entries };
  delete rest[key];
  return rest;
}

// The entries of a parsed record, or null when it is not one.
function entriesIn(parsed) {
  const entries = parsed?.schema === RECORD_SCHEMA ? parsed.entries : null;
  return entries && typeof entries === 'object' && !Array.isArray(entries) ? entries : null;
}
// The entries a damaged record still holds whole. A record in another format holds none: what it says is not known.
function wholeEntriesIn(text) {
  const entries = {};
  if (!text.includes(`"${RECORD_SCHEMA}"`)) return entries;
  for (const [part] of text.matchAll(/\{[^{}]*\}/g)) {
    let entry;
    try { entry = JSON.parse(part); } catch { continue; }
    if (typeof entry.settings_path === 'string' && path.isAbsolute(entry.settings_path) && typeof entry.value === 'string') entries[canonicalPath(entry.settings_path)] = entry;
  }
  return entries;
}
const troubleOf = (record) => (unread(record) ? `Toolkit's record of that setting ${recordTrouble(record)}` : '');

class ClaudeSubagentDepthSetting {
  #settingsPath; #recordPath; #record; #settingsWriter; #lockWaitMs;

  constructor({ environment = process.env, controlRoot, settingsWriteOptions, lockWaitMs = LOCK_WAIT_MS } = {}) {
    this.#lockWaitMs = lockWaitMs;
    const configDir = environment.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const root = controlRoot || environment.AI_AGENT_TOOLKIT_CONTROL_ROOT || path.join(os.homedir(), '.ai-agent-toolkit', 'agent-control');
    this.#settingsPath = path.resolve(configDir, 'settings.json');
    this.#settingsWriter = new HostJsonConfigWrite(this.#settingsPath, path.join(path.resolve(root), 'backups', 'claude-settings'), settingsWriteOptions);
    this.#recordPath = path.join(path.resolve(root), 'claude-subagent-depth.json');
    this.#record = new ToolkitRecordFile(this.#recordPath, { understand: entriesIn, backupDir: path.join(path.resolve(root), 'backups', 'damaged-records') });
  }

  // The settings file as raw text and parsed object; null text when the file is absent.
  #readSettings() {
    let text;
    try { text = fs.readFileSync(this.#settingsPath, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return { text: null, settings: {} };
      return { error: 'The Claude Code user settings file could not be read.' };
    }
    let settings;
    try { settings = JSON.parse(text.replace(/^﻿/, '')); }
    catch { return { error: 'The Claude Code user settings file is not valid JSON.' }; }
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'The Claude Code user settings file is not a JSON object.' };
    const env = settings.env;
    if (env !== undefined && (!env || typeof env !== 'object' || Array.isArray(env))) return { error: 'The Claude Code user settings `env` entry is not an object.' };
    return { text, settings };
  }

  // No entries left means no record file, so an empty record is never left behind.
  #saveRecord(entries) { this.#record.save(Object.keys(entries).length ? { schema: RECORD_SCHEMA, entries } : null); }

  // Setup's repair of a damaged record: the entries it still holds whole, with the damaged record kept in the
  // backups folder. A value whose entry is lost counts as the owner's, so it is kept.
  #rebuilt(record) {
    const entries = wholeEntriesIn(record.text);
    this.#record.backUp();
    this.#saveRecord(entries);
    return entries;
  }

  // Drops only this settings file's entry; entries for other settings files are never touched.
  #forgetEntry(key, record) {
    if (Object.hasOwn(record.entries, key)) this.#saveRecord(withoutEntry(record.entries, key));
  }

  // Writes the settings only when the file still holds the bytes this run read, so a
  // concurrent edit by Claude Code or the owner is never overwritten.
  #writeSettings(read, settings) {
    const current = fs.existsSync(this.#settingsPath) ? fs.readFileSync(this.#settingsPath, 'utf8') : null;
    if (current !== read.text) throw new Error('The Claude Code user settings file changed while setup was running; run setup again.');
    if (settings === null) { this.#settingsWriter.run(read.text, null); return; }
    const indent = read.text?.match(/^\{\r?\n(\s+)"/)?.[1] || 2;
    fs.mkdirSync(path.dirname(this.#settingsPath), { recursive: true });
    this.#settingsWriter.run(read.text, `${JSON.stringify(settings, null, indent)}\n`);
  }

  #stateOf(read, entry) {
    if (read.error) return { state: STATES.UNREADABLE, detail: read.error };
    const env = read.settings.env;
    if (!env || !Object.hasOwn(env, SETTING)) return { state: STATES.DEFAULT };
    const value = String(env[SETTING]);
    return entry?.value === value ? { state: STATES.TOOLKIT, value } : { state: STATES.OWNER, value };
  }

  // `unread`: the settings or the ownership record could not be read, so whether Toolkit's value is there is unknown.
  // `record_trouble`: what is wrong with the record, when it is there but does not read.
  inspect() {
    const read = this.#readSettings(), record = this.#record.read(), trouble = troubleOf(record);
    const found = this.#stateOf(read, entryOf(record.value || {}, canonicalPath(this.#settingsPath)));
    return { ...found, ...(read.error || trouble ? { unread: true } : {}), ...(trouble ? { record_trouble: trouble } : {}) };
  }

  // choice: disable | keep. Returns { status, changed, state, value?, detail?, record_rebuilt? }.
  // A damaged record is rebuilt first; one that cannot be read holds everything.
  // Every choice settles this settings file's entry: it is dropped when the key is absent or the owner changed
  // it, and kept while Toolkit still owns the value.
  apply(choice) {
    if (!['disable', 'keep'].includes(choice)) throw new Error(`Unsupported Claude subagent depth choice: ${choice}`);
    return this.#withRecordLock(() => this.#applyLocked(choice));
  }

  // Runs work while holding the record's lock file, created exclusively. Waits briefly for another run,
  // takes over a stale lock, and otherwise fails with a plain reason, changing nothing.
  #withRecordLock(work) {
    const lock = `${this.#recordPath}.lock`;
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    const deadline = Date.now() + this.#lockWaitMs;
    for (;;) {
      try { fs.writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' }); break; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let age = 0;
        try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
        if (age > LOCK_STALE_MS) { fs.rmSync(lock, { force: true }); continue; }
        if (Date.now() >= deadline) throw new Error('Another Toolkit setup run is changing the Claude Code depth setting; wait for it to finish, then run setup again.');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
    try { return work(); }
    finally { fs.rmSync(lock, { force: true }); }
  }

  #applyLocked(choice) {
    const read = this.#readSettings();
    const key = canonicalPath(this.#settingsPath);
    const stored = this.#record.read();
    if (stored.state === RECORD.UNREADABLE) return { status: 'held', changed: false, ...this.#stateOf(read), detail: `${troubleOf(stored)}.` };
    if (stored.state !== RECORD.DAMAGED) return this.#settle(choice, read, key, { entries: stored.value || {} });
    return { ...this.#settle(choice, read, key, { entries: this.#rebuilt(stored) }), record_rebuilt: true };
  }

  #settle(choice, read, key, record) {
    const before = this.#stateOf(read, entryOf(record.entries, key));
    if (choice === 'keep') {
      this.#settleKeep(key, record, before.state);
      return { status: 'kept', changed: false, ...before };
    }
    if (before.state === STATES.UNREADABLE) return { status: 'held', changed: false, ...before };
    // A value the owner set by hand stays exactly as it is; any stale entry for this file goes.
    if (before.state === STATES.OWNER) {
      this.#forgetEntry(key, record);
      return { status: 'owner-value-kept', changed: false, ...before };
    }
    if (before.state === STATES.DEFAULT) {
      this.#forgetEntry(key, record);
      return { status: 'claude-default', changed: false, ...before };
    }
    this.#turnOff(read, key, record);
    return { status: 'claude-default', changed: true, state: STATES.DEFAULT };
  }

  // keep changes no setting. A stale entry is dropped; an unreadable file leaves the entry alone, because the
  // key cannot be judged.
  #settleKeep(key, record, state) {
    if (state !== STATES.TOOLKIT && state !== STATES.UNREADABLE) this.#forgetEntry(key, record);
  }

  // Toolkit-owned: remove exactly the key, plus the env object and file only if Toolkit created them, then the entry.
  #turnOff(read, key, record) {
    const entry = entryOf(record.entries, key);
    const env = { ...read.settings.env };
    delete env[SETTING];
    const settings = { ...read.settings, env };
    if (entry.created_env === true && Object.keys(env).length === 0) delete settings.env;
    this.#writeSettings(read, entry.created_file === true && Object.keys(settings).length === 0 ? null : settings);
    this.#saveRecord(withoutEntry(record.entries, key));
  }
}

module.exports = Object.freeze({ ClaudeSubagentDepthSetting, SETTING, ONE_LAYER, STATES, LOCK_STALE_MS });
