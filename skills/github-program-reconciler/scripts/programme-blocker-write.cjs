'use strict';

// The checks on a task's blockers when `update --patch` writes them (#1808 rows 49 and 118), over the page each one
// names, so a wait that could never clear, or one wider than what the task needs, is refused before it is stored:
//   - a blocker that names a row (`task #<n> row <id>:`) or the part it holds (`holds row 5:`, `holds the owner test:`)
//     waits until every Toolkit copy that may run here reads those forms (programme-readers.cjs), since an older one
//     takes them for free text;
//   - the row it waits on is open on that task's page now, and each row it holds is open on this task's page, under a
//     number the page gave it: the place of a row moves when another is added;
//   - a blocker on a whole task (`task #<n>:`) whose words name a row of that task is refused with the row form: it
//     would wait until every other row of that task is done too. Until the row form may be written, it is taken as it
//     always was, and only a form this command takes is ever offered (PR 2211 G2 L3);
//   - one whose words are about the owner's test is refused with `holds the owner test:`, since it would hold the build,
//     the review and the merge as well (#1808 row 372);
//   - the task a blocker waits for exists here.
// Only a blocker this write adds is checked; one already stored may stay or be removed. A page that could not be read
// refuses the write, and a plain retry works.

const { blockerWait, endsItself, BlockerFacts } = require('./programme-blockers.cjs');
const { rowReader } = require('./programme-moved-rows.cjs');
const { BLOCKER_PARTS_READERS_SINCE, readersReady } = require('./programme-readers.cjs');

// The numbers a text gives after the word row or rows: `row 5`, `rows 5, 6 and 7`.
const ROW_WORDS = /\brows? ((?:[1-9][0-9]{0,3})(?:(?:, | and |, and )[1-9][0-9]{0,3})*)\b/gi;

// The rows of a page a text names: by number after the word row, or by their whole label when it is more than one plain
// word (`PR 2207 G2 L1`, `Audit rows`), each as the id the row form takes: null for a row that has neither (no number
// on its page yet, and no bold label), which no blocker can name.
function rowsNamed(text, page) {
  const numbers = new Set([...text.matchAll(ROW_WORDS)].flatMap(match => match[1].match(/[0-9]+/g).map(Number)));
  const words = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return page.rows.filter(row => {
    const label = String(row.label || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return numbers.has(row.id) || (/ |[0-9]/.test(label) && words.includes(` ${label} `));
  }).map(row => (page.numbered ? row.id : null) ?? (row.label ? String(row.label).replace(/:$/, '') : null));
}

// A blocker's words behind its wait, none where the wait stands alone.
const wordsOf = text => (text.includes(': ') ? text.slice(text.indexOf(': ') + 2) : '');

// Whether a blocker's words are about the owner's test: `the owner's test`, `owner UAT`, `the owner tests it`, `a test by the owner`.
const OWNER_TEST_WORDS = /\bowner(?:['\u2019]s)?(?: [a-z-]+)? (?:uat|tests?|testing|tested)\b|\b(?:uat|tests?|testing|tested) (?:by the owner|(?:that )?the owner (?:runs|does))\b/i;

// A note that reads as if something in it were waited for too, as "the reader lands first", "once it ships" or "follows the audit".
const CONDITION = /\b(?:until|unless|once|after|as soon as|only (?:if|when)|waits?|waiting|has to|have to|must|depends on|needs? (?:to|#\d+)|(?<!as )follows?)\b|\bfirst(?=\s*(?:$|[(.,;)]))/i;

class BlockerWrite {
  constructor({ ProgrammeError, binding, request, repository, facts = new BlockerFacts({ request, repository, pageRows: rowReader({ request, repository }) }) }) {
    Object.assign(this, { ProgrammeError, binding, facts });
  }

  refuse(text, why) {
    throw new this.ProgrammeError('PATCH_REFUSED', `Blocker "${text.length > 120 ? `${text.slice(0, 117)}...` : text}" was not written: ${why}.`);
  }

  page(issue, text) {
    const page = this.facts.page(issue);
    if (page === undefined) throw new this.ProgrammeError('BLOCKER_UNCHECKED', `The page of #${issue} could not be read to check the blocker "${text.slice(0, 120)}". Nothing was written; run the command again.`);
    return page;
  }

  // Checks the blockers `next` adds to `previous` on task `issue`. Returns the task's own page text when one of `next`
  // holds rows of it, for its open rows (programme-state.cjs noteOpenRows), else null.
  check({ issue, previous = [], next = [] }) {
    const waits = next.filter(text => typeof text === 'string').map(text => ({ text, wait: blockerWait(text), added: !previous.includes(text) }));
    for (const { text, wait, added } of waits) {
      if (!added || !wait) continue;
      const ready = readersReady(this.binding, BLOCKER_PARTS_READERS_SINCE);
      if ((wait.row || wait.holds) && !ready) {
        throw new this.ProgrammeError('READERS_NOT_READY', `A blocker on a row, or one that holds only a part of the task, is read only by Toolkit ${BLOCKER_PARTS_READERS_SINCE} or later, so it waits until the programme file's min_toolkit is that release. Nothing was written.`);
      }
      if (wait.row) this.waitsOnRow(text, wait);
      else if (wait.kind === 'task' && wait.target !== issue) this.waitsOnWhole(text, wait, ready);
      if (wait.holds?.rows) this.holdsRows(text, wait, issue);
    }
    const own = waits.find(({ wait }) => wait?.holds?.rows);
    return own ? this.page(issue, own.text)?.body ?? null : null;
  }

  // What the writer is told of each blocker it adds that a pass could end but for its other words, and of each that it ends whatever
  // its note names, or null.
  static note(previous = [], next = []) {
    const added = next.filter(text => !previous.includes(text) && blockerWait(text) && blockerWait(text).kind !== 'owner');
    const named = list => list.map(text => `"${text.slice(0, text.indexOf(': '))}"`).join(', ');
    const worded = added.filter(text => !endsItself(text)), noted = added.filter(text => endsItself(text) && CONDITION.test(wordsOf(text)));
    const ends = noted.length ? `${named(noted)} ends by itself once met: nothing in its \`note:\` is waited for. If those words name something else to wait for, write that as a blocker of its own.` : null;
    return [worded.length ? `${named(worded)} will not end by itself once met, as nothing says its other words are no wait. If they only explain, write them behind \`note:\`, such as \`${worded[0].slice(0, worded[0].indexOf(': '))}: note: ...\`; a second wait is a blocker of its own.` : null, ends].filter(Boolean).join(' ') || null;
  }

  waitsOnRow(text, wait) {
    this.page(wait.target, text);
    const row = this.facts.row(wait.target, wait.row);
    if (!row) this.refuse(text, `#${wait.target} is no task here`);
    if (row.state === 'ticked') this.refuse(text, `row ${wait.row} of #${wait.target} is ticked already, so there is nothing to wait for`);
    if (row.state !== 'open') this.refuse(text, `${row.why}: name an open row by the number its page shows, or by its whole bold label`);
  }

  waitsOnWhole(text, wait, ready) {
    const page = this.page(wait.target, text);
    if (!page) this.refuse(text, `#${wait.target} is no task here`);
    const read = ready ? this.facts.pageRows(page.body, wait.target) : {};
    const named = read.rows ? rowsNamed(wordsOf(text), read) : [];
    if (!named.length) {
      if (ready && !wait.holds && OWNER_TEST_WORDS.test(wordsOf(text))) this.refuse(text, `it holds the whole task until #${wait.target} closes, but its words are about the owner's test. Write \`task #${wait.target} holds the owner test: ...\`, which holds only that test and lets the build, review and merge go on; when the whole task must wait, say why without naming the owner's test`);
      return;
    }
    const whole = 'when the whole task must close first, say why without naming a row';
    const form = id => `\`task #${wait.target} row ${id}: ...\``;
    // Each form offered is one this command would take: the row reads open by that name.
    // A row with no number and no label (null) is neither open nor settled by any name: it has no number yet.
    const nameable = named.filter(id => id !== null);
    const open = nameable.filter(id => blockerWait(`task #${wait.target} row ${id}: x`)?.row === String(id) && this.facts.row(wait.target, id)?.state === 'open');
    if (!open.length) {
      const settled = nameable.filter(id => ['ticked', 'gone'].includes(this.facts.row(wait.target, id)?.state));
      this.refuse(text, `it waits for the whole of #${wait.target}, but its words name ${settled.length ? `a row of it, and row ${settled[0]} of #${wait.target} is settled already, so there is nothing to wait for on it` : 'a row of it that has no number yet, so no blocker can name it: the next row-write on its page gives one'}; ${whole}`);
    }
    this.refuse(text, `it waits for the whole of #${wait.target}, but its words name ${named.length === 1 ? 'a row' : 'rows'} of it. Write ${open.map(form).join(' and ')}, met when that row is ticked; for a row of this task that the wait holds, write \`task #${wait.target} holds row <id>: ...\`; ${whole}`);
  }

  holdsRows(text, wait, issue) {
    const page = this.page(issue, text);
    const read = page ? this.facts.pageRows(page.body) : { unreadable: `#${issue} is no task here` };
    if (read.unreadable) this.refuse(text, `the rows of #${issue} cannot be read: ${read.unreadable}`);
    if (!read.numbered) this.refuse(text, `the rows of #${issue} have no numbers yet: the next row-write on its page gives them`);
    const open = new Set(read.rows.filter(row => !row.settled).map(row => row.id));
    const wrong = wait.holds.rows.filter(id => !open.has(id));
    if (wrong.length) this.refuse(text, `#${issue} has no open row ${wrong.join(', ')}`);
  }
}

module.exports = Object.freeze({ BlockerWrite, rowsNamed });
