'use strict';

// A numbered list kept as one small file per entry, `<letter><n>.json` in one folder: the owner's open questions
// (toolkit-owner-questions.cjs, Q12) and the steps they have not done (toolkit-owner-steps.cjs, N3). A number is taken
// by creating its file, so two chats never share one, and it is never used again while the list is kept. A closed entry
// goes after KEEP_MS, all but the newest number, which holds the count. An entry that cannot be read is named, never
// left out unsaid: it may be open.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { patiently } = require('./toolkit-owed-turn-end.cjs');

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;

class NumberedFiles {
  #folder;
  #letter;
  #schema;
  #whole;
  #nowMs;
  // Tries left for busy files, shared by all the files one read or write touches, so a list whose files all stay
  // busy costs about a second and not one for each.
  #patience = null;
  // `whole(value)` says whether an entry read back holds what its list needs, beside its schema and its times.
  constructor({ folder, letter, schema, whole, nowMs = Date.now() }) {
    this.#folder = folder;
    this.#letter = letter;
    this.#schema = schema;
    this.#whole = whole;
    this.#nowMs = nowMs;
  }

  // The folder of one list (`name`) of a repository on this computer, beside its attention cache; `home` as in
  // programme-attention-cache.cjs.
  static folderOf(repository, name, home = null) {
    const { cacheFile } = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
    const file = cacheFile(repository, { home: home || os.homedir() });
    if (!file) throw new Error(`no repository to keep ${name} for`);
    return file.replace(/\.json$/, `.${name}`);
  }

  get folder() { return this.#folder; }
  get now() { return new Date(this.#nowMs).toISOString(); }
  labelOf(number) { return `${this.#letter}${number}`; }
  #file(number) { return path.join(this.#folder, `${this.labelOf(number)}.json`); }

  // The numbers taken, highest first. A folder that is not there yet holds none; any other failure throws.
  #numbers() {
    let names;
    try { names = patiently(() => fs.readdirSync(this.#folder), this.#patience); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const shape = new RegExp(`^${this.#letter}([1-9]\\d{0,6})\\.json$`);
    return names.map(name => Number(shape.exec(name)?.[1])).filter(Number.isInteger).sort((a, b) => b - a);
  }

  // One entry with its number; null when its file is gone. A file that cannot be read, or holds no entry (code
  // DAMAGED), throws.
  load(number) {
    let text;
    try { text = patiently(() => fs.readFileSync(this.#file(number), 'utf8'), this.#patience); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    let value = null;
    try { value = JSON.parse(text); } catch { /* damaged, below */ }
    const dated = value?.schema === this.#schema && Number.isFinite(Date.parse(value.asked_at)) && (!value.closed_at || Number.isFinite(Date.parse(value.closed_at)));
    if (!dated || !this.#whole(value)) throw Object.assign(new Error('not an entry of this list'), { code: 'DAMAGED' });
    return { ...value, number };
  }

  // Writes an entry over its own file; a save that fails leaves nothing beside it.
  save({ number, ...value }) {
    const beside = `${this.#file(number)}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(beside, `${JSON.stringify(value)}\n`, { mode: 0o600 });
      patiently(() => fs.renameSync(beside, this.#file(number)), this.#patience);
    } catch (error) { fs.rmSync(beside, { force: true }); throw error; }
    return { ...value, number };
  }

  // Takes the entry's number by making its file; false when another chat has it. A write that fails part way gives the
  // number back.
  #take({ number, ...value }) {
    let handle;
    try { handle = patiently(() => fs.openSync(this.#file(number), 'wx', 0o600), this.#patience); } catch (error) { if (error.code === 'EEXIST') return false; throw error; }
    try { fs.writeFileSync(handle, `${JSON.stringify(value)}\n`); } catch (error) {
      fs.closeSync(handle);
      fs.rmSync(this.#file(number), { force: true });
      throw error;
    }
    fs.closeSync(handle);
    return true;
  }

  // { open, closed, unread }: the open and the closed entries, oldest first, and the labels of those that could not be
  // read, each of which may be open.
  read() {
    this.#patience = { tries: 25 };
    const list = { open: [], closed: [], unread: [] };
    for (const number of this.#numbers().reverse()) {
      try {
        const value = this.load(number);
        if (value) list[value.closed_at ? 'closed' : 'open'].push(value);
      } catch { list.unread.push(this.labelOf(number)); }
    }
    return list;
  }

  // Keeps a new entry under the next free number: `fieldsOf(number)` gives its own fields.
  add(fieldsOf) {
    fs.mkdirSync(this.#folder, { recursive: true });
    const first = (this.#numbers()[0] || 0) + 1;
    for (let number = first; number < first + 50; number += 1) {
      const value = { schema: this.#schema, ...fieldsOf(number), asked_at: this.now, number };
      if (!this.#take(value)) continue;
      this.#prune();
      return value;
    }
    throw Object.assign(new Error('no number is free'), { code: 'EEXIST' });
  }

  // Closes an open entry, keeping of it what `kept(entry)` gives; false when none has that number. A damaged one is
  // closed too, as `blank`, so it does not count as open for good.
  close(number, { kept, blank }) {
    this.#patience = { tries: 25 };
    let value;
    try { value = this.load(number); } catch (error) {
      if (error.code !== 'DAMAGED') throw error;
      value = { ...blank, asked_at: this.now, number };
    }
    if (!value || value.closed_at) return false;
    this.save({ schema: this.#schema, ...kept(value), asked_at: value.asked_at, number, closed_at: this.now });
    return true;
  }

  // Old closed entries, and a save cut off by a stopped program.
  #prune() {
    const remove = file => { try { fs.rmSync(file, { force: true }); } catch { /* the next one tries again */ } };
    for (const number of this.#numbers().slice(1)) {
      try {
        const value = this.load(number);
        if (value?.closed_at && this.#nowMs - Date.parse(value.closed_at) > KEEP_MS) remove(this.#file(number));
      } catch { /* not read: it may be open */ }
    }
    for (const name of fs.readdirSync(this.#folder).filter(entry => entry.endsWith('.tmp'))) {
      const file = path.join(this.#folder, name);
      try { if (this.#nowMs - fs.statSync(file).mtimeMs > DAY_MS) remove(file); } catch { /* gone already */ }
    }
  }
}

module.exports = Object.freeze({ KEEP_MS, NumberedFiles });
