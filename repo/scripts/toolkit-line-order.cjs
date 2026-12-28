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
// Bash's own words that may stand in front of a command.
const FRONT = /^(?:if|elif|while|until|then|do|else|fi|done|esac|[{}!]|time|-p|function)$/;
// A block at the start of a list of commands: tied to nothing, no `||` in it yet (`run`), no `&&` that waits for more.
const FRESH = () => ({ list: { job: false }, tied: false, run: 0, waits: false });

class LineOrder {
  // By part: the innermost block it stands in (`block`), with the list of commands it is in there.
  #steps = new Map();
  // The innermost open block, each with the one around it (`outer`), which stays as it is while this one is open. A block
  // is never changed, only replaced, so every part keeps the one it saw and a deep line needs no copy of them all.
  #block = null;
  #parts;
  // The first two parts that hold each word, by their order, and those whose command the line does not spell out.
  #first = new Map();
  #unnamed = [];

  // `parts` are what the guard's reader gives for `text`: its own parts in order, then those of the scripts they run.
  constructor(text, parts) {
    this.#open('line');
    const nested = parts.findIndex(({ at }, order) => order > 0 && at <= parts[order - 1].at);
    this.#parts = nested < 0 ? parts : parts.slice(0, nested);
    let last = null;
    const byPlace = new Map();
    for (const [order, part] of this.#parts.entries()) {
      const before = this.#parts[order - 1];
      const gap = text.slice(before ? before.at + before.raw.length : 0, part.at);
      const step = { order, part, piped: false, torn: null, next: /^\s*&&\s*$/.test(gap), block: null };
      this.#between(gap, last, step, /[<>]$/.test(before?.raw ?? ''), part.raw.startsWith('>'));
      const words = part.words.map(word => word.text);
      // A part is a command of its own: not words of the one in front of a `$(...)`, but for one that sets names only.
      step.setsOnly = words.every(word => SETS.test(word));
      step.whole = !step.torn || (step.torn.setsOnly && step.torn.whole);
      this.#now({ waits: false });
      const led = this.#words(words, step);
      step.plain = !led;
      step.block = this.#block;
      this.#steps.set(part, step);
      byPlace.set(part.at, part);
      for (const text of words) {
        for (const word of new Set([text, ...text.split(/[\s;&|()]+/)])) {
          const orders = this.#first.get(word) ?? [];
          if (orders.length < 2 && orders.at(-1) !== order) this.#first.set(word, [...orders, order]);
        }
      }
      const command = part.words.find(({ text }) => !SETS.test(text) && !FRONT.test(text));
      if (this.#unnamed.length < 2 && (command?.vars || command?.open)) this.#unnamed.push(order);
      last = step;
    }
    // What follows the last part may still pipe it on or send it to the background.
    if (last) this.#between(text.slice(last.part.at + last.part.raw.length), last, {}, /[<>]$/.test(last.part.raw), false);
    for (const part of nested < 0 ? [] : parts.slice(nested)) this.#steps.set(part, { inside: byPlace.get(part.at) });
  }

  #open(kind, more = {}) {
    if (this.#block) this.#now({ waits: false });
    this.#block = { kind, id: Symbol(kind), depth: (this.#block?.depth ?? -1) + 1, outer: this.#block, ...FRESH(), ...more };
    this.#now({});
  }

  // Puts something else in the innermost block. In one that is `sure`, no `||` stands in it or around it.
  #now(more) { const block = { ...this.#block, ...more }; this.#block = { ...block, sure: !block.run && (block.outer?.sure ?? true) }; }

  // Ends the innermost block, where it is one of `kinds`.
  #close(kinds) {
    const ended = this.#block;
    if (!ended.outer || !kinds.includes(ended.kind)) return null;
    this.#block = ended.outer;
    return ended;
  }

  // A new list of commands, tied to nothing before it.
  #list(more = {}) { this.#now({ ...FRESH(), ...more }); }

  // Reads what stands between the parts `last` and `step`. An `&` of a redirection (`2>&1`, `&>x`) parts nothing.
  #between(gap, last, step, from, to) {
    const found = [...gap.matchAll(BETWEEN)];
    // The command whose words go on behind a `)`, and the name a `()` makes a function.
    let torn = null;
    let named = null;
    for (const [at, { 0: sign, index }] of found.entries()) {
      const block = this.#block;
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
        if (block.kind === 'case') { this.#list({ id: Symbol('case') }); continue; }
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
      this.#now({ tied: true, waits: true, run: block.run + Number(sign === '||') });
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
    if (set.piped || !set.whole) return false;
    const mine = set.block;
    let its = read.block;
    // The outermost function around what reads, inside the block of what sets.
    let deeper = null;
    for (; its.depth > mine.depth; its = its.outer) deeper = its.body ?? deeper;
    if (its.id !== mine.id) return false;
    // What stands in a function runs where its name is called, or a command that may be that name.
    if (set.order >= read.order && !(deeper && ![...this.#first.get(deeper.name) ?? [], ...this.#unnamed].some(order => order < set.order && order !== deeper.order))) return false;
    const together = mine.list === its.list;
    // Behind an `&&` it has run only for what goes on by `&&`, through pipes too, and no `||`.
    return mine.tied ? together && !mine.run && !its.run : together || !mine.list.job;
  }

  // Whether `two` runs only where `one`, right in front of it, has ended well, and all in front of that in their list.
  onlyAfter(one, two) {
    const [first, then] = [this.#steps.get(one), this.#steps.get(two)];
    return Boolean(then.next && first.block && !first.piped && then.order === first.order + 1 && then.block.sure);
  }

  // The part whose words a part goes on with, behind a `$(...)` or a redirection (`2>&1`), or null.
  goesOn(part) { return this.#steps.get(part).torn?.part ?? null; }

  // The part whose script a part stands in, or null.
  runsIn(part) { return this.#steps.get(part).inside ?? null; }

  // Whether a part begins with its command, with none of bash's words in front.
  isPlain(part) { return Boolean(this.#steps.get(part).plain); }
}

module.exports = Object.freeze({ LineOrder });
