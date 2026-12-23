'use strict';

// Where a chat's merges that wait for the owner are kept (toolkit-claude-held-merges.cjs, #1808 row 267). Its own
// module, since both the prompt and tool hook and the turn-end check use it and it needs neither.

const { ChatMemory } = require('./toolkit-owed-turn-end.cjs');

const HELD_SCHEMA = 'toolkit.held-merges.v1';
// A merge kept longer than this is no longer named: the turn-end check still lists its pull request. It stays in the
// file until it is settled, so a clock that jumped ahead for a while loses none.
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// How long taking one off waits for another program: short, since the answer to the user's tap waits with it.
const SETTLE_WAIT_MS = 1000;
const same = (item, repository, pr) => item.repository.toLowerCase() === repository.toLowerCase() && item.pr === pr;

// The merges one chat keeps, in a file beside the owed check's memory of it (`memoryFile`): { repository, pr, sha, at },
// one a pull request. Each change is one update of the file, so of two merges held at once neither is lost.
class HeldMerges {
  #memory; #nowMs;
  constructor(memoryFile, nowMs = Date.now()) {
    this.#memory = new ChatMemory(memoryFile.replace(/\.json$/, '.merges.json'), HELD_SCHEMA);
    this.#nowMs = nowMs;
  }
  // { merges, lost }: `lost` says there is a file and it cannot be read; nothing is then written over it.
  read() {
    const stored = this.#memory.read();
    return { merges: this.#all(stored).filter(item => this.#nowMs - item.at < KEEP_MS), lost: !stored && this.#memory.kept };
  }
  #all(stored) {
    return (Array.isArray(stored?.merges) ? stored.merges : []).filter(item => typeof item?.repository === 'string' && Number.isInteger(item.pr) && typeof item.sha === 'string');
  }
  // Whether it was saved.
  hold({ repository, pr, sha }) {
    return this.#memory.update((stored, lost) => (lost ? undefined
      : { merges: [...this.#all(stored).filter(item => !same(item, repository, pr)), { repository, pr, sha, at: this.#nowMs }] }));
  }
  settle(repository, pr) { this.#keep(item => !same(item, repository, pr)); }
  // At a turn end that read which pull requests of `repository` are open: one merged or closed waits for no card.
  keepOpen(repository, open) { this.#keep(item => item.repository.toLowerCase() !== repository.toLowerCase() || open.includes(item.pr)); }
  #keep(wanted) {
    // One not taken off, as where another program holds the file too long, is named once more and checked first.
    if (!this.#all(this.#memory.read()).every(wanted)) this.#memory.update((stored, lost) => (lost ? undefined : { merges: this.#all(stored).filter(wanted) }), SETTLE_WAIT_MS);
  }
  // A file that cannot be read starts again, once the controller was told so.
  restart() { this.#memory.update((stored, lost) => (lost ? { merges: [] } : undefined)); }
}

module.exports = Object.freeze({ HeldMerges });
