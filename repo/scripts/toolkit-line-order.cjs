'use strict';

// Which commands of a bash line have certainly run, in the same shell, once another one runs, for the reader of places
// that nobody can know (toolkit-unknown-places.cjs). The failure it prevents: a value set where it may not be
// (`false && D=x`, `(D=x)`, a case, `D=x &`) was taken as set, so `cd $D` went to the home folder unseen.
//
// It has no shell reader of its own: the folder guard's reader parts the line (commandParts), and only what stands
// between two parts, and bash's own words at the front of one, is read here. What it cannot place is not certain.
// Not covered: a command that ends the line early (`exit`), since then nothing behind it runs either.

// What may stand between two parts, longest first.
const BETWEEN = /\|&|\|\||&&|;;&?|;&|[|&;\n()`]/g;
const ENDS_LIST = /^(?:;|\n|&|;;&?|;&)$/;
const SETS = /^[A-Za-z_]\w*\+?=/;

class LineOrder {
  // By part: the blocks it stands in, outermost first, each with the list of commands it is in there.
  #steps = new Map();
  #blocks = [];
  #parts;

  // `parts` are what the guard's reader gives for `text`: its own parts in order, then those of the scripts they run.
  constructor(text, parts) {
    this.#open('line');
    const nested = parts.findIndex(({ at }, order) => order > 0 && at <= parts[order - 1].at);
    this.#parts = nested < 0 ? parts : parts.slice(0, nested);
    let last = null;
    for (const [order, part] of this.#parts.entries()) {
      const before = this.#parts[order - 1];
      const gap = text.slice(before ? before.at + before.raw.length : 0, part.at);
      const step = { order, part, piped: false, torn: null, next: /^\s*&&\s*$/.test(gap), blocks: null };
      this.#between(gap, last, step, /[<>]$/.test(before?.raw ?? ''), part.raw.startsWith('>'));
      const words = part.words.map(word => word.text);
      this.#blocks.at(-1).waits = false;
      const led = this.#words(words, step);
      step.plain = !led;
      step.blocks = this.#blocks.map(({ id, list, tied, run, body }) => ({ id, list, tied, run, body }));
      this.#steps.set(part, step);
      last = step;
    }
    // What follows the last part may still pipe it on or send it to the background.
    if (last) this.#between(text.slice(last.part.at + last.part.raw.length), last, {}, /[<>]$/.test(last.part.raw), false);
    for (const part of nested < 0 ? [] : parts.slice(nested)) this.#steps.set(part, { inside: this.#parts.findLast(({ at }) => at === part.at) });
  }

  #open(kind, more = {}) { if (this.#blocks.length) this.#blocks.at(-1).waits = false; this.#blocks.push({ kind, id: Symbol(kind), list: { job: false }, tied: false, run: 0, waits: false, ...more }); }

  // Ends the innermost block, where it is one of `kinds`.
  #close(kinds) { return this.#blocks.length > 1 && kinds.includes(this.#blocks.at(-1).kind) ? this.#blocks.pop() : null; }

  // A new list of commands, tied to nothing before it.
  #list() { Object.assign(this.#blocks.at(-1), { list: { job: false }, tied: false, run: 0, waits: false }); }

  // Reads what stands between the parts `last` and `step`. An `&` of a redirection (`2>&1`, `&>x`) parts nothing.
  #between(gap, last, step, from, to) {
    const found = [...gap.matchAll(BETWEEN)];
    // The command whose words go on behind a `)`, and the name a `()` makes a function.
    let torn = null;
    let named = null;
    for (const [at, { 0: sign, index }] of found.entries()) {
      const block = this.#blocks.at(-1);
      if (sign === '&' && ((from && index === 0) || (to && index === gap.length - 1))) { if (at === 0) step.torn = last; continue; }
      if (sign === '(') {
        const opener = at === 0 && index === 0 ? last : null;
        this.#open('(', { opener, body: named });
        [torn, named] = [null, null];
        continue;
      }
      if (sign === ')') {
        torn = null;
        // In a case, the end of a pattern.
        if (block.kind === 'case') { block.id = Symbol('case'); this.#list(); continue; }
        while (this.#close(['test', 'branch', 'case', '{'])) { /* one that its own word did not end */ }
        const ended = this.#close(['(']);
        torn = ended?.opener ?? null;
        named = found[at - 1]?.[0] === '(' && last ? { name: last.part.words.at(-1).text, order: last.order } : null;
        continue;
      }
      if (sign === '`') {
        const ended = this.#close(['`']);
        if (ended) torn = ended.opener; else this.#open('`', { opener: last });
        continue;
      }
      torn = null;
      if (sign !== '\n') named = null;
      if (ENDS_LIST.test(sign)) {
        // A line break behind `&&` ends nothing.
        if (sign === '\n' && block.waits) continue;
        if (sign === '&') block.list.job = true;
        this.#list();
        continue;
      }
      Object.assign(block, { tied: true, waits: true, run: block.run + Number(sign === '||') });
      if (sign === '|' || sign === '|&') { step.piped = true; if (last) last.piped = true; }
    }
    if (torn) step.torn = torn;
    step.named = named;
  }

  // Opens and ends the blocks that bash's words at the front of a part do. Whether one stands there.
  #words(words, step) {
    for (const [at, word] of words.entries()) {
      if (/^(?:if|while|until|elif)$/.test(word)) { if (word === 'elif') this.#close(['branch']); this.#open('test'); } else if (/^(?:then|do|else)$/.test(word)) { this.#close(word === 'else' ? ['branch'] : ['test']); this.#open('branch'); } else if (/^(?:fi|done|esac|\})$/.test(word)) this.#close(word === 'esac' ? ['case'] : word === '}' ? ['{'] : ['branch']);
      else if (word === '{') this.#open('{', { body: step.named ?? (words[at - 2] === 'function' ? { name: words[at - 1], order: step.order } : null) });
      else if (word === 'case') { this.#open('case'); return true; } else if (!/^(?:!|time|-p|function)$/.test(word) && words[at - 1] !== 'function') return at > 0;
    }
    return true;
  }

  // Whether the command of `one` has certainly run, where its value stays, once that of `two` runs.
  ranBefore(one, two) {
    const [set, read] = [this.#steps.get(one), this.#steps.get(two)];
    // Commands of one script are read as a line of their own.
    if (set.inside || read.inside) return set.inside === read.inside;
    if (set.piped || !this.#whole(set) || !set.blocks.every(({ id }, depth) => read.blocks[depth]?.id === id)) return false;
    const deeper = read.blocks.slice(set.blocks.length).find(({ body }) => body)?.body;
    // What stands in a function runs where its name is called.
    if (set.order >= read.order && !(deeper && !this.#parts.some(({ words }, order) => order < set.order && order !== deeper.order && words.some(({ text }) => text === deeper.name)))) return false;
    const [mine, its] = [set.blocks.at(-1), read.blocks[set.blocks.length - 1]];
    const together = mine.list === its.list;
    // Behind an `&&` it has run only for what goes on by `&&`, through pipes too, and no `||`.
    return mine.tied ? together && !mine.run && !its.run : together || !mine.list.job;
  }

  // Whether a part is a command of its own: not words of the one in front of a `$(...)`, but for one that sets names only.
  #whole({ torn }) { return !torn || (torn.part.words.every(({ text }) => SETS.test(text)) && this.#whole(torn)); }

  // Whether `two` runs only where `one`, right in front of it, has ended well, and all in front of that in their list.
  onlyAfter(one, two) {
    const [first, then] = [this.#steps.get(one), this.#steps.get(two)];
    return Boolean(then.next && first.blocks && !first.piped && then.order === first.order + 1 && then.blocks.every(({ run }) => !run));
  }

  // The part whose words a part goes on with, behind a `$(...)` or a redirection (`2>&1`), or null.
  goesOn(part) { return this.#steps.get(part).torn?.part ?? null; }

  // The part whose script a part stands in, or null.
  runsIn(part) { return this.#steps.get(part).inside ?? null; }

  // Whether a part begins with its command, with none of bash's words in front.
  isPlain(part) { return Boolean(this.#steps.get(part).plain); }
}

module.exports = Object.freeze({ LineOrder });
