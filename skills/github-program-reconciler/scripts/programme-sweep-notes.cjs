'use strict';

// Private, per-computer notes beside the existing refresh lock: how long each phase of the latest
// refresh took and how many GitHub requests it made, by family, and how far a pass came
// (PassProgress). No facts, no payloads.
const fs = require('node:fs');
const path = require('node:path');
const { RECORD, ToolkitRecordFile, recordTrouble } = require('../../../repo/scripts/toolkit-record-file.cjs');
const { ProgrammeError } = require('./resolve-executable.cjs');

const METRICS_SCHEMA = 'toolkit.programme-sweep-metrics.v1';
const PHASES = ['entry', 'inventory', 'planning', 'state', 'page', 'links', 'order', 'pr_links', 'task_pages', 'lifecycle', 'closing', 'unknown'];
const COUNTER_MAX = 1000000;
const bounded = n => Math.max(0, Math.min(COUNTER_MAX, Math.floor(n)));

// Windows can briefly hold the previous name open. Keep the old file in place and retry only the
// atomic rename, while the same lock still owns the note. A permanent refusal remains a refusal.
function replaceOwnedNote(draft, name, lock) {
  const waits = [5, 15, 35];
  for (let attempt = 0; ; attempt++) {
    if (!lock.owns()) throw new ProgrammeError('PASS_LOCK_LOST', 'The pass lost its lock before saving a sweep note.');
    try { fs.renameSync(draft, name); return; }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= waits.length) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waits[attempt]);
    }
  }
}

function family(method, endpoint, store) {
  if (endpoint === 'graphql') return 'graphql';
  const pathname = endpoint.split('?')[0].toLowerCase();
  if (pathname === store || pathname.startsWith(store + '/')) return method === 'GET' ? 'store_read' : 'store_write';
  if (pathname.includes('/contents/') || pathname.includes('/git/') || pathname.includes('/branches/')) return method === 'GET' ? 'state_read' : 'state_write';
  if (method !== 'GET') return 'public_effect';
  if (/\/pulls(?:\/|$)/.test(pathname)) return 'pull';
  if (pathname.includes('/comments')) return 'comment';
  if (pathname.includes('/sub_issues')) return 'native';
  if (/\/issues(?:\/|$)/.test(pathname)) return 'issue';
  return 'other';
}

class SweepNotes {
  constructor({ file, lock, clock }) {
    this.file = file;
    this.lock = lock;
    this.clock = clock;
    this.begin();
  }

  begin() {
    this.phases = Object.create(null);
    this.phase = 'entry';
    this.since = this.clock();
    this.reads = null;
  }

  phaseAt(name) {
    if (name === this.phase) return;
    this.measure();
    this.phase = PHASES.includes(name) ? name : 'unknown';
    this.since = this.clock();
  }

  row() {
    return this.phases[this.phase] ??= { elapsed_ms: 0, requests: {} };
  }

  measure() {
    const row = this.row();
    row.elapsed_ms = bounded(row.elapsed_ms + Math.max(0, this.clock() - this.since));
    this.since = this.clock();
  }

  request(method, endpoint, privateRepo, options, run) {
    const key = family(method, endpoint, privateRepo);
    const counts = this.row().requests;
    counts[key] = bounded((counts[key] || 0) + 1);
    return run(options);
  }

  // Passive: a measurement that cannot be saved never decides whether programme work can run.
  saveMetrics() {
    this.measure();
    const name = this.file + '.metrics';
    const draft = name + '.' + this.lock.token + '.draft';
    try {
      const value = { schema: METRICS_SCHEMA, phases: this.phases, ...(this.reads ? { reads: this.reads } : {}) };
      fs.writeFileSync(draft, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
      replaceOwnedNote(draft, name, this.lock);
    } catch { /* not saved this time */ }
    finally { try { fs.unlinkSync(draft); } catch { /* already renamed, or never written */ } }
  }
}

// Beside the lock, never inside it: a killed process leaves its last durable progress for the next
// lock owner. Only that owner may replace or remove the note. `validate` is the check of a stop's facts
// (validatePassDiagnostics), handed in because programme state itself reads this module. It is read, and a damaged one kept,
// as any record Toolkit keeps (toolkit-record-file.cjs); it is written by the lock's owner alone (replaceOwnedNote).
const NOTE_KEYS = ['started_at', 'phase', 'done', 'total'];
class PassProgress {
  constructor(file, lock, validate) {
    this.file = file ? `${file}.progress` : null;
    this.lock = lock;
    this.interrupted = null;
    if (!this.file) return;
    this.record = new ToolkitRecordFile(this.file, { backupDir: path.dirname(this.file), understand: ({ token, unreported, ...note }) => {
      const stop = { cause: 'interrupted', phase: note.phase, done: note.done, total: note.total, started_at: note.started_at }, errors = [];
      validate(errors, stop, 'progress');
      return errors.length || Object.keys(note).some(key => !NOTE_KEYS.includes(key)) || typeof token !== 'string' || !token || typeof unreported !== 'boolean' ? null : { stop, unreported };
    } });
    const found = this.record.read();
    if (found.state === RECORD.UNREADABLE) throw new ProgrammeError('PASS_PROGRESS_INVALID', `The pass progress note ${recordTrouble(found)}; nothing changed, run this again.`);
    if (found.state === RECORD.DAMAGED) this.setAside();
    else if (found.value?.unreported) this.interrupted = found.value.stop;
  }
  // A power cut can leave the note empty or cut in half. It is kept beside itself for inspection, and the pass goes on with
  // a stop nobody can place. The failure this prevents: one such note stopped every findings refresh of a computer until
  // somebody removed it by hand (#1808 row 363).
  setAside() {
    const started_at = fs.statSync(this.file).mtime.toISOString();
    this.record.backUp();
    this.interrupted = { cause: 'interrupted', phase: 'unknown', done: 0, total: 0, started_at };
    this.save(this.interrupted);
  }
  write(diagnostics) {
    this.last = diagnostics;
    // Preserve an interrupted predecessor until its finding has reached the attention document.
    if (this.file) this.save(this.interrupted || diagnostics);
  }
  save(d) {
    if (!this.lock.owns()) throw new ProgrammeError('PASS_LOCK_LOST', 'The pass lost its lock before writing progress.');
    const note = { token: this.lock.token, started_at: d.started_at, phase: d.phase, done: d.done, total: d.total, unreported: true };
    const draft = `${this.file}.${this.lock.token}.draft`;
    fs.writeFileSync(draft, `${JSON.stringify(note)}\n`, { mode: 0o600 });
    replaceOwnedNote(draft, this.file, this.lock);
  }
  reported() { this.interrupted = null; this.onReported?.(); if (this.last) this.write(this.last); }
  finish() {
    if (this.file && this.lock.owns() && !this.interrupted) fs.rmSync(this.file, { force: true });
  }
}

module.exports = { PassProgress, SweepNotes, replaceOwnedNote };
