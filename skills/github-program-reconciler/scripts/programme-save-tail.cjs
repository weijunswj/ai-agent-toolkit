'use strict';

// What a command does after it saved a task's document, in as few waits as its order allows: the save's own
// read-back, the task's two pages (programme-row-paint.cjs) and its handover file (programme-handover.cjs). The failure
// it prevents: these made fourteen GitHub calls one after another, more than half of a save's time.
//
// The order that matters is kept, and only calls that do not depend on each other share a wait:
// 1. GitHub answered the document's write: its read-back and every read the pages and the file need start together. A
//    save that does not read back stops the command there, before a page or the file is written.
// 2. The page plans are made and the holder is checked, the file is drawn, and its write starts (`beforeEdits`).
// 3. The page edits go out one by one, as before; then the file's answer is taken (`afterEdits`), so no store write of
//    the painter's ever runs beside it, and its read-back starts beside the pages'.
// 4. `finish` gives the file's outcome, which is WRITTEN only once it read back. A command that drew no page writes the
//    file there.

const { readAhead } = require('./programme-side-calls.cjs');
const { RowPainter } = require('./programme-row-paint.cjs');

class SaveTail {
  #context;
  #issue;
  #keeper;
  #gate;
  #started = false;
  #file = null;

  // `keeper` is the command's HandoverKeeper; `gate` names the command in the file.
  constructor({ context, issue, keeper, gate }) {
    this.#context = context;
    this.#issue = issue;
    this.#keeper = keeper;
    this.#gate = gate;
  }

  // Told by the store once GitHub answered a write (StateStore `alongside`). Only this task's own save starts the reads.
  answered({ kind, number, doc, commit }) {
    if (kind !== 'child' || number !== this.#issue || this.#started) return;
    this.#started = true;
    const { store, transport, repository, parentDoc, writer } = this.#context;
    readAhead(transport, [store.pathRead(store.docPath(kind, number), commit),
      ...(parentDoc ? RowPainter.reads({ store, repository, issue: number, child: doc, parentDoc, writer }) : []),
      ...this.#keeper.reads(number)]);
  }

  beforeEdits() { this.#file ??= this.#keeper.begin(this.#issue, { gate: this.#gate }); }

  afterEdits() { this.#file?.answered(); }

  // { outcome, reason? }, as HandoverKeeper.refresh gives it.
  finish() {
    this.beforeEdits();
    return this.#file.finish();
  }
}

module.exports = Object.freeze({ SaveTail });
