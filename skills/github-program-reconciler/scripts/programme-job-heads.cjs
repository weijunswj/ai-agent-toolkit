'use strict';

// The pull requests the jobs of one task returned on, read live from GitHub for the heads no sweep has seen yet. Two
// jobs of a task never work on one pull request (programme-jobs.cjs), and the sweep's list (private.pr_heads) says
// which head is whose only after a pass. The failure this prevents: a slice was started on, or returned on, the pull
// request the task's own builder had just returned on, because no pass had run in between. Reads only; a failed read
// throws, so the command that asked writes nothing.

const { taskPrHeads } = require('./programme-jobs.cjs');

const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

class JobHeads {
  #reader; #jobsOf; #trainRows; #read = new Map();
  // `reader` is the programme's ProgrammeGraphReader; `jobsOf` and `trainRows` are programme-state.cjs's own.
  constructor({ reader, jobsOf, trainRows }) {
    this.#reader = reader;
    this.#jobsOf = jobsOf;
    this.#trainRows = trainRows;
  }

  // The heads of every return on the task, with `atHead`, that the task does not know a pull request for:
  // [{ pr, head, now }], `now` true while the pull request is still at that head. One on no pull request is left out.
  seen(doc, atHead = null) {
    const { prs, headPr } = taskPrHeads(doc);
    const heads = this.#jobsOf(doc).views().flatMap(({ doc: view }) => (view.gate?.returns || []).map(entry => entry.at_head));
    return [...new Set([atHead, ...heads])].filter(head => isSha(head) && !headPr.has(head)).map(head => this.#of(head, prs)).filter(Boolean);
  }

  // The pull request `head` was made on: the one at it now, else the one that holds it and is not stacked on another
  // that does, else of several the task's own one opened first. A merge train carries other pull requests, so it is
  // nobody's.
  #of(head, known) {
    if (!this.#read.has(head)) this.#read.set(head, this.#reader.commitPulls(head));
    const pulls = this.#read.get(head).filter(pr => Number.isSafeInteger(pr?.number) && pr.number > 0 && !(this.#trainRows(pr.body) || []).length);
    const at = pulls.filter(pr => pr.head?.sha === head);
    const below = pulls.filter(pr => !pulls.some(other => other !== pr && other.head?.ref && other.head.ref === pr.base?.ref));
    const pr = (at.length ? at : below).sort((a, b) => known.has(b.number) - known.has(a.number) || a.number - b.number)[0];
    return pr ? { pr: pr.number, head, now: at.length > 0 } : null;
  }
}

module.exports = Object.freeze({ JobHeads });
