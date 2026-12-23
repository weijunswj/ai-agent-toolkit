'use strict';

// Where a chat's merges that wait for the owner are kept (toolkit-claude-held-merges.cjs, #1808 row 267). Its own
// module, since both the prompt and tool hook and the turn-end check use it and it needs neither.

const { ChatMemory } = require('./toolkit-owed-turn-end.cjs');

const HELD_SCHEMA = 'toolkit.held-merges.v1';
// A merge kept longer than this is no longer named: the turn-end check still lists its pull request.
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const same = (item, repository, pr) => item.repository.toLowerCase() === repository.toLowerCase() && item.pr === pr;

// The merges one chat keeps, in a file beside the owed check's memory of it (`memoryFile`): { repository, pr, sha, at },
// one a pull request.
class HeldMerges {
  #memory; #nowMs;
  constructor(memoryFile, nowMs = Date.now()) {
    this.#memory = new ChatMemory(memoryFile.replace(/\.json$/, '.merges.json'), HELD_SCHEMA);
    this.#nowMs = nowMs;
  }
  // { merges, lost }: `lost` says there is a file and it cannot be read; nothing is then written over it.
  read() {
    const stored = this.#memory.read();
    const merges = (Array.isArray(stored?.merges) ? stored.merges : []).filter(item => typeof item?.repository === 'string' && Number.isInteger(item.pr) && typeof item.sha === 'string' && this.#nowMs - item.at < KEEP_MS);
    return { merges, lost: !stored && this.#memory.kept };
  }
  // Whether it was saved.
  hold({ repository, pr, sha }) {
    const { merges, lost } = this.read();
    return !lost && this.#memory.write({ merges: [...merges.filter(item => !same(item, repository, pr)), { repository, pr, sha, at: this.#nowMs }] });
  }
  settle(repository, pr) { this.#keep(item => !same(item, repository, pr)); }
  // At a turn end that read which pull requests of `repository` are open: one merged or closed waits for no card.
  keepOpen(repository, open) { this.#keep(item => item.repository.toLowerCase() !== repository.toLowerCase() || open.includes(item.pr)); }
  #keep(wanted) {
    const { merges } = this.read();
    const kept = merges.filter(wanted);
    if (kept.length < merges.length) this.#memory.write({ merges: kept });
  }
  // A file that cannot be read starts again, once the controller was told so.
  restart() { this.#memory.write({ merges: [] }); }
}

module.exports = Object.freeze({ HeldMerges });
