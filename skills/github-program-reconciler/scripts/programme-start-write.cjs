'use strict';

// The write of a start that takes a lane (#1808 row 458): one commit on the store's branch, made only from the very commit its lanes
// were judged on (programme-state.cjs StateBatch, commitBatch), so nothing is locked. The failure it prevents: two starts had both
// judged the one free lane, each wrote its own task's file, and both took it. Any commit to the store makes the save fail, a journal's
// too, so it is tried TRIES times, and judged on a new read only where a task's or the parent's file changed.

const { StateBatch, ProgrammeError, canonicalText } = require('./programme-state.cjs');

// A save takes about 5 seconds here; the store's log of a busy evening (300 commits in 4.4 hours, up to 12 a minute) left none of 8 tries out.
const TRIES = 8;
const LISTED_MOST = 300; // GitHub names no more changed files than this in one answer.

class StartWrite {
  #store; #parent; #judged; #judge;
  // `judged` is the store snapshot the lanes were judged on, and `judge(parent, snapshot)` judges them again or refuses the start.
  constructor({ store, parent, judged, judge }) { [this.#store, this.#parent, this.#judged, this.#judge] = [store, parent, judged, judge]; }

  // As StateStore.mutate, for the document of the task the start is for.
  save(issue, { writer, change, create = null }) {
    const store = this.#store, batch = new StateBatch(store, this.#since(this.#judged), this.#parent);
    const again = (doc, how) => {
      this.#judge(batch.parent(), batch.snapshot);
      return change(doc, how);
    };
    const staged = batch.mutate('child', issue, { writer, create, change: again });
    if (staged.outcome === 'NOOP') return staged;
    for (let left = TRIES - 1; ; left -= 1) {
      try {
        const { written: [saved] } = store.commitBatch(batch, { message: 'programme state: start', tries: 1, again: '', readBack: (commit, [entry]) => this.#readBack(commit, entry) });
        return saved ? { outcome: 'WRITTEN', doc: saved.doc, sha: saved.blob } : { ...staged, outcome: 'NOOP' };
      } catch (error) {
        if (error.code === 'GH_FAILED') throw new ProgrammeError('GH_FAILED', `${error.message.replace(/\.?$/, '.')} Whether this start was saved is not known. Run the same line again: nothing is saved twice.`, error.details);
        if (error.code !== 'STATE_BRANCH_BUSY') throw error;
        if (!left) throw new ProgrammeError('STATE_BRANCH_BUSY', `The programme store got another commit during each of the ${TRIES} tries to save this start, so nothing was written. Run the same line again.`);
      }
      batch.rerun(this.#since(batch.snapshot), store);
      const refused = batch.dropped.get(`child:${issue}`);
      if (refused) throw refused;
    }
  }

  // The store as it is now: `last` while its branch has not moved, `last` at the new commit where nothing it holds changed since, else read again.
  #since(last) {
    const { transport, store: { repository, path }, reads } = this.#store;
    const commit = transport.request(...reads.branch()).json?.commit, head = commit?.sha, tree = commit?.commit?.tree?.sha;
    if (head && head === last.head) return last;
    const { json } = head && tree ? transport.request('GET', `repos/${repository}/compare/${last.head}...${head}`) : {};
    const document = file => typeof file === 'string' && file.startsWith(path) && /^(?:parent|issue)-\d+\.json$/.test(file.slice(path.length));
    const same = json?.status === 'ahead' && Array.isArray(json.files) && json.files.length < LISTED_MOST && !json.files.some(file => document(file.filename) || document(file.previous_filename));
    return same ? { ...last, head, tree } : this.#store.readSnapshot();
  }

  // The start's file at the commit made, read with what the command reads next (programme-save-tail.cjs), as a file's own write is.
  #readBack(commit, entry) {
    const { kind, number, doc, path, text } = entry;
    this.#store.alongside?.({ kind, number, doc, commit });
    const back = this.#store.readPath(path, kind, commit);
    if (!back.doc || canonicalText(back.doc) !== text) throw new ProgrammeError('STATE_READBACK_MISMATCH', `${path} did not read back as written.`);
    entry.blob = back.sha;
  }
}

module.exports = Object.freeze({ StartWrite });
