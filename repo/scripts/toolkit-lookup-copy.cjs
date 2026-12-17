'use strict';

// The lookup's copy of one repository's tasks, pull requests and writers' comments, so a search need not
// read GitHub in full each time. It holds nothing that is not on GitHub, is never trusted alone (what it
// gives is checked on GitHub before it is shown, or the answer says it was not), and can be deleted at
// any time: a missing, damaged or foreign one is thrown away and read again in full.
//
// It sits in Toolkit's scratch folder on this computer, which `toolkit cleanup` empties when it is stale
// and `remove toolkit` removes. A new copy is written beside the old one and then takes its name, so a
// reader sees one or the other, never a mix; of two written at once the later name stands, and what it
// lacks is asked for again by its own time.

const fs = require('node:fs/promises');
const path = require('node:path');
const { mergeComments, OVERLAP_MS } = require('../../skills/github-program-reconciler/scripts/programme-read-cache.cjs');
const { userStateDirectory } = require('./toolkit-user-state.cjs');
const { keptItem } = require('./toolkit-lookup-records.cjs');

const SCHEMA = 'toolkit.lookup-copy.v2';
// A builder marks its file after every batch of pages; one silent this long was stopped.
const BUILD_SILENT_MS = 10 * 60 * 1000;
// Windows refuses to replace a file another process has open: it is read in a moment, so try again.
const RENAME_WAITS_MS = [50, 200, 500];

const isText = value => typeof value === 'string';
const isTime = value => isText(value) && Number.isFinite(Date.parse(value));
const isIssue = value => Number.isSafeInteger(value?.number) && value.id === value.number && isText(value.node) && isText(value.title) && isText(value.body) && isText(value.state) && isTime(value.created_at) && isText(value.association);
const isComment = value => Number.isSafeInteger(value?.id) && Number.isSafeInteger(value.issue) && isText(value.node) && isText(value.body) && isTime(value.created_at) && isText(value.association);

class DisposableCopy {
  #repository; #directory; #file; #fs; #now;

  // `repository`: "owner/name". `directory`, `files` and `now` are passed in by tests.
  constructor({ repository, directory = path.join(userStateDirectory(), 'tmp', 'lookup'), files = fs, now = Date.now }) {
    this.#repository = repository.toLowerCase();
    this.#directory = directory;
    this.#file = path.join(directory, `${this.#repository.replace('/', '--')}.json`);
    this.#fs = files;
    this.#now = now;
  }

  // { repository, read_at, issues, comments }, or null when there is none to build on.
  async load({ signal } = {}) {
    let value;
    try { value = JSON.parse(await this.#fs.readFile(this.#file, { encoding: 'utf8', signal })); } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
    const good = value?.schema === SCHEMA && value.repository === this.#repository && isTime(value.read_at)
      && Array.isArray(value.issues) && value.issues.every(isIssue) && Array.isArray(value.comments) && value.comments.every(isComment);
    return good ? value : null;
  }

  // What a full read gave, begun at `readAt` (epoch ms).
  whole({ issues, comments }, readAt) {
    return { schema: SCHEMA, repository: this.#repository, read_at: new Date(readAt).toISOString(), issues: issues.map(keptItem), comments: comments.map(keptItem) };
  }

  // `value` with what changed since laid over it; `readAt` null keeps its own time, when not all was read.
  merged(value, { issues = [], comments = [], gone = [] }, readAt = null) {
    const left = new Set(gone);
    const lay = (stored, changed) => (changed.length || left.size ? mergeComments(stored, changed.map(keptItem)).filter(item => !left.has(item.node)) : stored);
    return { ...value, issues: lay(value.issues, issues), comments: lay(value.comments, comments), ...(readAt === null ? {} : { read_at: new Date(readAt).toISOString() }) };
  }

  // The time to ask GitHub for changes from.
  since(value) { return new Date(Date.parse(value.read_at) - OVERLAP_MS).toISOString(); }

  ageMs(value) { return this.#now() - Date.parse(value.read_at); }

  // True when saved. A failed save leaves the old copy, and the next read asks for the same changes again.
  async save(value) {
    const draft = `${this.#file}.${process.pid}-${this.#now()}.draft`;
    try {
      await this.#fs.mkdir(this.#directory, { recursive: true });
      await this.#fs.writeFile(draft, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: 'wx' });
      for (let tries = 0; ; tries += 1) {
        try { await this.#fs.rename(draft, this.#file); await this.#fs.rm(this.#unread, { force: true }).catch(() => {}); return true; } catch (error) {
          if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || tries >= RENAME_WAITS_MS.length) throw error;
          await new Promise(done => { setTimeout(done, RENAME_WAITS_MS[tries]); });
        }
      }
    } catch {
      await this.#fs.rm(draft, { force: true }).catch(() => {});
      return false;
    }
  }

  // A first copy is made in the background, so when GitHub cannot be read the reason is kept here for the
  // next message to say: { at (epoch ms), reason }, or null. A saved copy ends it.
  get #unread() { return `${this.#file}.unread`; }

  async noteUnread(reason) {
    await this.#fs.mkdir(this.#directory, { recursive: true }).then(() => this.#fs.writeFile(this.#unread, JSON.stringify({ at: this.#now(), reason }), { mode: 0o600 })).catch(() => {});
  }

  async unread({ signal } = {}) {
    try {
      const { at, reason } = JSON.parse(await this.#fs.readFile(this.#unread, { encoding: 'utf8', signal }));
      return Number.isFinite(at) && isText(reason) ? { at, reason } : null;
    } catch { return null; }
  }

  // Marks that this process is reading GitHub for the copy: { beat(), end() }, or null when another one is.
  // It only saves a second read of the same pages; two readers at once do no harm.
  async claim() {
    const mark = `${this.#file}.building`;
    await this.#fs.mkdir(this.#directory, { recursive: true });
    for (let tries = 0; tries < 2; tries += 1) {
      try {
        await this.#fs.writeFile(mark, `${process.pid}\n`, { mode: 0o600, flag: 'wx' });
        return {
          beat: async () => { const at = new Date(this.#now()); await this.#fs.utimes(mark, at, at).catch(() => {}); },
          end: async () => { await this.#fs.rm(mark, { force: true }).catch(() => {}); },
        };
      } catch (error) {
        if (error.code !== 'EEXIST' || await this.building()) return null;
        await this.#clear();
      }
    }
    return null;
  }

  async building() {
    try { return this.#now() - (await this.#fs.stat(`${this.#file}.building`)).mtimeMs < BUILD_SILENT_MS; } catch { return false; }
  }

  // Removes what a stopped builder of this repository left: its mark and half-written copies.
  async #clear() {
    const own = path.basename(this.#file);
    for (const name of await this.#fs.readdir(this.#directory).catch(() => [])) {
      if (name === `${own}.building` || (name.startsWith(`${own}.`) && name.endsWith('.draft'))) await this.#fs.rm(path.join(this.#directory, name), { force: true }).catch(() => {});
    }
  }
}

module.exports = Object.freeze({ DisposableCopy });
