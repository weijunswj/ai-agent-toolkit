'use strict';

// What a command does after it saved a task's document, in as few waits as its order allows: the save's own
// read-back, the task's two pages (programme-row-paint.cjs) and its handover file (programme-handover.cjs), where the
// command keeps one. The failure it prevents: these made fourteen GitHub calls one after another, more than half of a
// save's time.
//
// The order that matters is kept, and only reads share a call. A check that stands right before a write is read right
// before that write:
// 1. GitHub answered the document's write: its read-back, the reads the file needs, the pages and the holder are one
//    call. A save that does not read back stops the command there, before a page or the file is written.
// 2. The file is drawn (`drawFile`). The painter then edits, on the pages and the holder of that call while it is the
//    newest one; where anything was asked for since, it reads both again first (programme-joined-reads.cjs `latest`).
// 3. The page edits go out one by one and are read back, with the file's own check of its store beside (`besideReadBack`),
//    asked again with every re-read of a page.
// 4. `finish` writes the file, last, against the version read in 1. A document saved since the file was drawn (the
//    painter marks a page it could not draw) has it drawn again first.

const { readAhead } = require('./programme-joined-reads.cjs');
const { HANDOVER_AFTER, savedTask, afterSave } = require('./programme-early-reads.cjs');
const { RowPainter } = require('./programme-row-paint.cjs');

class SaveTail {
  #context;
  #issue;
  #keeper;
  #gate;
  #also;
  #started = false;
  #write = null;

  // `keeper` is the command's HandoverKeeper, null for a command that leaves the file alone; `gate` names the command in
  // the file; `also()` gives the other reads the command makes after its save.
  constructor({ context, issue, keeper, gate, also = () => [] }) {
    this.#context = context;
    this.#issue = issue;
    this.#keeper = keeper;
    this.#gate = gate;
    this.#also = also;
  }

  // Told by the store once GitHub answered a write (StateStore `alongside`). Only this task's own save names the reads.
  answered({ kind, number, doc, commit }) {
    this.#write = null;
    if (kind !== 'child' || number !== this.#issue || this.#started) return;
    this.#started = true;
    const { store, transport, repository, parentDoc, writer } = this.#context;
    readAhead(transport, [store.reads.path(store.docPath(kind, number), commit),
      ...(parentDoc ? RowPainter.reads({ store, repository, issue: number, child: doc, parentDoc, writer }) : []),
      ...(this.#keeper ? this.#keeper.reads(number) : []), ...this.#also()]);
  }

  // What the file's write reads right before it, while there is a file to write.
  besideReadBack() { return this.#keeper ? this.#keeper.checks() : []; }

  drawFile() { if (this.#keeper) this.#write ??= this.#keeper.draw(this.#issue, { gate: this.#gate }); }

  // { outcome, reason? }, as HandoverKeeper.refresh gives it, or null with no file to keep.
  finish() {
    this.drawFile();
    return this.#write ? this.#write() : null;
  }

  // Runs one command (`command()` gives its result), and with it what follows its save.
  static run(args, { context, deps, now, command }) {
    const issue = savedTask(args);
    if (!issue) return command();
    const keeper = HANDOVER_AFTER.has(args.command) ? new (require('./programme-handover.cjs').HandoverKeeper)({ context, now }) : null;
    const tail = new SaveTail({ context, issue, keeper, gate: `after ${args.command}`, also: () => afterSave(args, context, deps) });
    context.tail = tail;
    context.store.alongside = saved => tail.answered(saved);
    try {
      const result = command();
      const handover = tail.finish();
      if (!handover) return result;
      if (handover.outcome === 'FAILED') (deps.stderr || process.stderr).write(`Handover not rewritten: ${handover.reason}\n`);
      return { ...result, handover };
    } finally {
      context.tail = null;
      context.store.alongside = null;
    }
  }
}

module.exports = Object.freeze({ SaveTail });
