'use strict';

// Whether the Toolkit folder that Codex's marketplace is bound to could take the marketplace back:
//   usable       it holds the marketplace file, so a switch that fails can go back to it
//   gone         it is not there: the folder above it can be read, and it is not in there
//   unreachable  its drive is not connected, or this account may not read it. It can come back
//   unusable     it is there, but holds no Toolkit marketplace
// From a folder that is gone setup switches with no way back, so what it cannot read is not gone. One case still reads as
// gone: a disk that is not connected, when it belongs outside MOUNTS or another disk has its drive letter now. So setup asks about it.
const fs = require('node:fs');
const path = require('node:path');
const { findTomlSection, parseTomlSectionValues } = require('./codex-toml-sections.cjs');

const MISSING = new Set(['ENOENT', 'ENOTDIR']);
const plain = (folder) => String(folder || '').replace(/^\\\\\?\\(?=[a-z]:)/i, '').replace(/^\\\\\?\\UNC\\/i, '\\\\');
// Where a system puts drives and shares by itself; a disk can be set up elsewhere. One that is not connected leaves an empty folder there, or none.
const MOUNTS = /^\/(?:mnt|media|run\/media|Volumes)(?=\/)/;

class PreviousFolder {
  #folder; #marketplaceFile; #marketplace; #fs; #windows;

  constructor(folder, { marketplaceFile, marketplace }, { files = fs, windows = process.platform === 'win32' } = {}) {
    this.#folder = plain(folder);
    this.#marketplaceFile = marketplaceFile;
    this.#marketplace = marketplace;
    this.#fs = files;
    this.#windows = windows;
  }

  get state() {
    if (!this.#isFullPath()) return 'unreachable';
    try { this.#fs.lstatSync(this.#folder); } catch (error) {
      return MISSING.has(error.code) && this.#notInFolderAbove() ? 'gone' : 'unreachable';
    }
    return this.#holdsMarketplace();
  }

  get #path() { return this.#windows ? path.win32 : path.posix; }

  // A folder of another system (WSL and Windows can share one Codex home) says nothing about this one.
  #isFullPath() { return this.#windows ? /^(?:[a-z]:[\\/]|\\\\[^\\?.])/i.test(this.#folder) : this.#folder.startsWith('/'); }

  #notInFolderAbove() {
    let missing = this.#path.resolve(this.#folder);
    for (;;) {
      const above = this.#path.dirname(missing);
      if (above === missing) return false; // the drive or share itself is not there
      const found = this.#read(above);
      if (found === 'unknown') return false;
      if (found !== 'missing') return !found.some((name) => name.toLowerCase() === this.#path.basename(missing).toLowerCase()) && this.#driveConnected(above);
      missing = above;
    }
  }

  // The names in a folder, 'missing', or 'unknown' when it cannot be read or is a link that leads nowhere.
  #read(folder) {
    try { return this.#fs.readdirSync(folder); } catch (error) {
      if (!MISSING.has(error.code)) return 'unknown';
      try { return this.#fs.lstatSync(folder).isFile() ? [] : 'unknown'; } catch (gone) { return MISSING.has(gone.code) ? 'missing' : 'unknown'; }
    }
  }

  #driveConnected(above) {
    const [mounts] = this.#windows ? [] : MOUNTS.exec(`${above}/`) || [];
    return !mounts || this.#fs.statSync(above).dev !== this.#fs.statSync(mounts).dev;
  }

  #holdsMarketplace() {
    let text;
    try { text = this.#fs.readFileSync(this.#path.join(this.#folder, this.#marketplaceFile), 'utf8'); } catch (error) {
      if (!MISSING.has(error.code) && error.code !== 'EISDIR') return 'unreachable';
      try { this.#fs.statSync(this.#folder); return 'unusable'; } catch { return 'unreachable'; } // a link that leads nowhere
    }
    try { return JSON.parse(text.replace(/^\ufeff/, ''))?.name === this.#marketplace ? 'usable' : 'unusable'; } catch { return 'unusable'; }
  }
}

// ---- the other marketplaces ----------------------------------------------------------------------

// Codex prints no list at all while one marketplace in its config has none of these files. It leaves its own out.
const MARKETPLACE_FILES = ['.agents/plugins/marketplace.json', '.agents/plugins/api_marketplace.json', '.claude-plugin/marketplace.json', '.cursor-plugin/marketplace.json'];
const CODEX_OWN = ['openai-bundled', 'openai-bundled-alpha', 'openai-primary-runtime'];
const MARKETPLACE_SECTION = /^\s*\[\s*marketplaces\s*\.\s*(["']?)([\w-]+)\1\s*\]\s*(?:#.*)?$/gm;

// The marketplaces that keep Codex from printing a list, by name: those whose folder has no such file and that Codex
// named in what it said (`said`), so another failure is never put down to them. local: a folder of the user's.
// fetched: Codex's own copy of a repository, which it can get again.
function marketplacesWithoutFolder({ configText, codexHome, except, said }, files = fs) {
  const missing = { local: [], fetched: [] };
  for (const [, , name] of String(configText).matchAll(MARKETPLACE_SECTION)) {
    if ([except, ...CODEX_OWN].includes(name) || !new RegExp(`[\`'"]${name}[\`'"]`).test(said)) continue;
    let values;
    try { values = parseTomlSectionValues(findTomlSection(configText, new RegExp(`^marketplaces\\s*\\.\\s*["']?${name}["']?$`))); } catch { continue; }
    const local = values.source_type === 'local';
    const folder = local ? values.source : path.join(codexHome, '.tmp', 'marketplaces', name);
    if (!folder) continue;
    const holdsOne = MARKETPLACE_FILES.some((file) => { try { return files.statSync(path.join(folder, file)).isFile(); } catch { return false; } });
    if (!holdsOne) missing[local ? 'local' : 'fetched'].push(name);
  }
  return missing;
}

module.exports = { PreviousFolder, marketplacesWithoutFolder };
