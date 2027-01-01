'use strict';

// The hub folder (~/.ai-agent-toolkit/current) as a run that was cut off can leave it. The bridge replaces that
// folder whole: the old one is set aside beside it under a name of its own, then the new one takes its place. A run
// that ends in between leaves no folder, or half of one where Windows made it copy, and the old one whole beside it.
// This says which of these is so and finds that whole one. It changes nothing but by the two moves below, which the
// bridge asks for while it holds the update lock, and it deletes nothing.

const fs = require('node:fs');
const path = require('node:path');
const { samePath } = require('./toolkit-canonical-path.cjs');
const { RECORD, ToolkitRecordFile } = require('./toolkit-record-file.cjs');

const HUB = Object.freeze({ WHOLE: 'whole', MISSING: 'missing', DAMAGED: 'damaged' });
const plainObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Where setup keeps the managed checkout, under the folder that holds the hub.
const managedCheckoutIn = (controlRoot) => path.join(controlRoot, 'source', 'ai-agent-toolkit');

class HubFolder {
  #path; #rename;

  constructor(hubPath, { rename = fs.renameSync } = {}) {
    this.#path = path.resolve(hubPath);
    this.#rename = rename;
  }

  // One record of a hub folder, or null for none and for a damaged one. One that is there and cannot be read now
  // (another program holds it) says nothing about the folder, so it stops the run; the next one reads it again.
  #record(folder, name) {
    const read = new ToolkitRecordFile(path.join(folder, name), { understand: plainObject }).read();
    if (read.state === RECORD.UNREADABLE) throw new Error(`Toolkit's update record ${path.join(folder, name)} cannot be read now (file error ${read.code})`);
    return read.state === RECORD.OK ? read.value : null;
  }

  #state() { return this.#record(this.#path, 'state.json'); }

  stands() {
    if (this.#state()) return HUB.WHOLE;
    return fs.lstatSync(this.#path, { throwIfNoEntry: false }) ? HUB.DAMAGED : HUB.MISSING;
  }

  // A free name for the folder that is set aside.
  setAsidePath() {
    return path.join(path.dirname(this.#path), `.${path.basename(this.#path)}.backup-${process.pid}-${Date.now()}`);
  }

  // Every one set aside, whole or not, newest first.
  #setAside() {
    const parent = path.dirname(this.#path);
    const pattern = new RegExp(`^\\.${escaped(path.basename(this.#path))}\\.backup-\\d+-(\\d+)$`);
    let names;
    try { names = fs.readdirSync(parent); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return names.map((name) => ({ folder: path.join(parent, name), at: Number(pattern.exec(name)?.[1]) }))
      .filter(({ at }) => Number.isFinite(at)).sort((left, right) => right.at - left.at);
  }

  // Whether a hub ever stood here: where none is left, one set aside tells it, also a damaged one.
  wasHere() { return this.#setAside().length > 0; }

  // The newest folder set aside that is whole: a plain folder with both records, written for this very hub. Null for none.
  newestSetAside() {
    for (const { folder } of this.#setAside()) {
      if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) continue;
      const manifest = this.#record(folder, 'manifest.json');
      const state = this.#record(folder, 'state.json');
      if (state && manifest?.checksum && samePath(manifest.hub_path, this.#path)) return { folder, state };
    }
    return null;
  }

  // The managed checkout in its standard place, or '' when that is no checkout of Toolkit. One it may not look at stops the run.
  managedCheckout() {
    const checkout = managedCheckoutIn(path.dirname(this.#path));
    return ['.git', 'skills', path.join('repo', 'scripts', 'toolkit-local-bridge.cjs')].every((part) => fs.statSync(path.join(checkout, part), { throwIfNoEntry: false })) ? checkout : '';
  }

  // The checkout this computer updates from: as recorded here, else in the whole folder set aside, else the standard one.
  recordedCheckout() {
    const state = this.#state() || this.newestSetAside()?.state;
    return state ? state.repo_path || '' : this.managedCheckout();
  }

  // A damaged folder is kept beside the hub, never deleted.
  setDamagedAside() {
    if (this.stands() === HUB.DAMAGED) this.#rename(this.#path, this.setAsidePath());
  }

  putBack({ folder }) {
    this.setDamagedAside();
    this.#rename(folder, this.#path);
  }
}

module.exports = Object.freeze({ HUB, HubFolder, managedCheckoutIn });
