'use strict';

// One of the small JSON records Toolkit keeps under ~/.ai-agent-toolkit about what it wrote on this computer.
// A record that is there but does not read is never the same as no record: a caller that took it for none would
// forget what Toolkit owns, close a problem that is still open or write over the good record. So read() says
// which of the two it is, and why.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const RECORD = Object.freeze({ NONE: 'none', OK: 'ok', DAMAGED: 'damaged', UNREADABLE: 'unreadable' });
// Another program (a virus scanner, a backup, another Toolkit run replacing the file) can hold a file for a
// moment on Windows, so these are tried again before the record counts as one that cannot be read.
const HELD = Object.freeze(['EACCES', 'EBUSY', 'EPERM']);
const TRIES = 3;
const PAUSE_MS = 50;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

class ToolkitRecordFile {
  #file; #understand; #backupDir;

  // understand: (parsed JSON) => the record's value, or null for anything that is not this record.
  // backupDir: where a damaged record is kept once it is replaced.
  constructor(file, { understand, backupDir }) {
    this.#file = file;
    this.#understand = understand;
    this.#backupDir = backupDir;
  }

  #text() {
    for (let tried = 1; ; tried += 1) {
      try { return fs.readFileSync(this.#file, 'utf8'); }
      catch (error) {
        if (!HELD.includes(error.code) || tried === TRIES) throw error;
        sleep(PAUSE_MS);
      }
    }
  }

  // { state: 'none' } | { state: 'ok', value } | { state: 'damaged', text } | { state: 'unreadable', code }.
  // A folder in the record's place is damage: no later try reads it.
  read() {
    let text;
    try { text = this.#text(); }
    catch (error) {
      if (error.code === 'ENOENT') return { state: RECORD.NONE };
      return error.code === 'EISDIR' ? { state: RECORD.DAMAGED, text: '' } : { state: RECORD.UNREADABLE, code: error.code || 'unknown' };
    }
    let value = null;
    try { value = this.#understand(JSON.parse(text.replace(/^\uFEFF/, ''))); } catch { /* damaged */ }
    return value === null || value === undefined ? { state: RECORD.DAMAGED, text } : { state: RECORD.OK, value };
  }

  // Keeps a copy of a damaged record before it is replaced; a folder in its place is moved there.
  backUp() {
    fs.mkdirSync(this.#backupDir, { recursive: true });
    const kept = path.join(this.#backupDir, `${path.basename(this.#file, '.json')}.${new Date().toISOString().replace(/[:.]/g, '-')}.${crypto.randomUUID().slice(0, 8)}.json`);
    if (fs.statSync(this.#file).isDirectory()) fs.renameSync(this.#file, kept);
    else fs.copyFileSync(this.#file, kept, fs.constants.COPYFILE_EXCL);
  }

  // Replaces the record in one step. No value means nothing is recorded, so no file is left behind.
  save(record) {
    if (!record) { fs.rmSync(this.#file, { force: true }); return; }
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    try { fs.renameSync(temp, this.#file); }
    catch (error) { fs.rmSync(temp, { force: true }); throw error; }
  }
}

const unread = ({ state }) => state === RECORD.DAMAGED || state === RECORD.UNREADABLE;
// What is wrong with a record that does not read, in words that follow its name.
const recordTrouble = ({ state, code }) => (state === RECORD.DAMAGED ? 'is damaged' : `cannot be read (file error ${code})`);

module.exports = Object.freeze({ RECORD, ToolkitRecordFile, recordTrouble, unread });
