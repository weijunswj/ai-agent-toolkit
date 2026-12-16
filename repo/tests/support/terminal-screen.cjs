'use strict';

// A terminal window as text, for tests of prompts that redraw or wipe what was typed: feed it what a program
// wrote and read the rows a person would still see. It wraps like Windows Terminal and xterm (a row that is
// exactly full wraps only when the next character arrives), takes the cursor and erase sequences Node's
// readline writes, and rewraps long lines when the window is resized. Anything else it is sent throws.

const WIDE = /[ᄀ-ᅟ⺀-鿿가-힣豈-﫿＀-｠\u{1f300}-\u{1faff}]/u;
const ESCAPE = '\u001b[';

class TerminalScreen {
  // Each row is { cells: [], wrapped }, where wrapped means the next row continues it.
  #rows = [{ cells: [], wrapped: false }];
  #row = 0;
  #column = 0;
  #full = false;

  constructor(columns) { this.columns = columns; }

  // The rows as a person sees them, with no trailing spaces or empty last rows.
  get lines() {
    const lines = this.#rows.map(({ cells }) => Array.from(cells, (cell) => cell ?? ' ').join('').trimEnd());
    while (lines.length && !lines.at(-1)) lines.pop();
    return lines;
  }

  write(text) {
    for (let rest = String(text); rest;) {
      if (rest.startsWith(ESCAPE)) {
        const [whole, count, action] = /^\u001b\[(\d*)([A-Z])/.exec(rest) || [];
        if (!whole) throw new Error(`unknown terminal sequence ${JSON.stringify(rest.slice(0, 8))}`);
        this.#sequence(action, count);
        rest = rest.slice(whole.length);
        continue;
      }
      const character = String.fromCodePoint(rest.codePointAt(0));
      this.#put(character);
      rest = rest.slice(character.length);
    }
    return true;
  }

  // Joins each wrapped line and wraps it again at the new width; the cursor stays on its character.
  resize(columns) {
    const lines = [[]];
    let at;
    this.#rows.forEach(({ cells, wrapped }, index) => {
      const line = lines.at(-1);
      if (index === this.#row) at = { line, offset: line.length + this.#column };
      line.push(...Array.from({ length: wrapped ? this.columns : cells.length }, (_, column) => cells[column] ?? ' '));
      if (!wrapped) lines.push([]);
    });
    lines.pop();
    this.#rows = lines.flatMap((line) => {
      const last = Math.max(1, Math.ceil(line.length / columns), line === at.line ? Math.floor(at.offset / columns) + 1 : 0) - 1;
      return Array.from({ length: last + 1 }, (_, part) => ({ cells: line.slice(part * columns, (part + 1) * columns), wrapped: part < last, line, part }));
    });
    this.#row = this.#rows.findIndex(({ line, part }) => line === at.line && part === Math.floor(at.offset / columns));
    this.#column = at.offset % columns;
    this.columns = columns;
    this.#full = false;
  }

  #down() {
    this.#row += 1;
    if (this.#row === this.#rows.length) this.#rows.push({ cells: [], wrapped: false });
  }

  #put(character) {
    if (character === '\r') { this.#column = 0; this.#full = false; return; }
    if (character === '\n') { this.#down(); this.#full = false; return; }
    if (character < ' ') throw new Error(`unknown control character ${JSON.stringify(character)}`);
    const width = WIDE.test(character) ? 2 : 1;
    if (this.#full || this.#column + width > this.columns) {
      this.#rows[this.#row].wrapped = true;
      this.#down();
      this.#column = 0;
    }
    const { cells } = this.#rows[this.#row];
    cells[this.#column] = character;
    if (width === 2) cells[this.#column + 1] = '';
    this.#column += width;
    this.#full = this.#column === this.columns;
    if (this.#full) this.#column -= 1;
  }

  #sequence(action, count) {
    const by = Number(count || 1);
    this.#full = false;
    if (action === 'A') this.#row = Math.max(0, this.#row - by);
    else if (action === 'B') { for (let left = by; left; left -= 1) this.#down(); }
    else if (action === 'C') this.#column = Math.min(this.columns - 1, this.#column + by);
    else if (action === 'D') this.#column = Math.max(0, this.#column - by);
    else if (action === 'G') this.#column = Math.min(this.columns, by) - 1;
    else if (action === 'J' && Number(count || 0) === 0) {
      this.#rows.length = this.#row + 1;
      Object.assign(this.#rows[this.#row], { cells: this.#rows[this.#row].cells.slice(0, this.#column), wrapped: false });
    } else if (action === 'K' && count === '2') Object.assign(this.#rows[this.#row], { cells: [], wrapped: false });
    else throw new Error(`unknown terminal sequence ${count}${action}`);
  }
}

module.exports = { TerminalScreen };
