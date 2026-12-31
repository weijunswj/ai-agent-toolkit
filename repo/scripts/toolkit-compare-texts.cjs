'use strict';

// The texts toolkit-compare-main.cjs asks about: the cases of a reader's own tests, cut where a command, a word, a group or a
// quoted script starts, and joined again in seeded order. In a case, X stands for the command that must be stopped.

const acorn = require('acorn');

const MARK = /\bX\b/;
const LONGEST = Object.freeze({ text: 300, command: 90 }); // of a joined text, and of a command put in the place of another
const DRAWS_PER_TEXT = 60; // before too few different texts is said
const CLOSED_BY = new Map([['if', 'fi'], ['while', 'done'], ['until', 'done'], ['for', 'done'], ['case', 'esac'], ['(', ')'], ['{', '}']]);
const CLOSES = new Set(CLOSED_BY.values());
const hasX = text => MARK.test(text);
// Every plain string of the named top-level lists of a test file, as { list, texts }. One that is missing, computed or without an X
// is an error that names it, or cases would be left out unseen; with `mayLack` a missing list is left out. So is a list that other
// lines of the file change, and a case written as the name of an entry.
function readCases(source, file, tables, { mayLack = false } = {}) {
  let body; try { body = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, locations: true }).body; } catch (error) { throw new Error(`${file} could not be read as code: ${error.message}`); }
  const declared = new Map(body.flatMap(node => node.declarations || []).map(one => [one.id.name, one.init]));
  return tables.flatMap(table => {
    if (!declared.has(table)) { if (mayLack) return []; throw new Error(`${file} has no table ${table}`); }
    const unread = (node, why) => { throw new Error(`${file}, table ${table}, line ${node.loc.start.line}: ${why}`); };
    for (const node of changesOf(body, table)) unread(node, 'the list is changed or renamed here, so its cases cannot all be read; write them where the list is declared');
    const cases = []; const walk = node => {
      if (node?.type === 'ArrayExpression') node.elements.forEach(walk);
      else if (node?.type === 'ObjectExpression') node.properties.forEach(({ key, computed, value, ...rest }) => { if (computed || hasX(String(key?.value ?? ''))) unread(key, 'the name of this entry is computed or holds an X, and only what an entry holds is read'); walk(value || rest); });
      else if (node?.type === 'Literal' && typeof node.value === 'string') cases.push(node.value);
      else if (node?.type === 'TemplateLiteral' && !node.expressions.length) cases.push(node.quasis[0].value.cooked);
      else throw new Error(`${file}, table ${table}, line ${(node || declared.get(table)).loc.start.line}: this entry is computed, so its case cannot be read; write it out as a plain string`);
    };
    walk(declared.get(table)); if (!cases.some(hasX)) throw new Error(`${file}, table ${table} holds no case with an X`);
    return [{ list: table, texts: cases }];
  });
}

// The places of a file that change a list after its declaration, or give it a second name to be changed by. A change through a
// loop variable or inside another function that is handed the list is not seen.
const CHANGERS = new Set(['push', 'unshift', 'splice', 'pop', 'shift', 'fill', 'copyWithin', 'assign', 'defineProperty', 'defineProperties', 'call', 'apply', 'set']);
function changesOf(node, list) {
  if (!node || typeof node !== 'object') return []; if (Array.isArray(node)) return node.flatMap(one => changesOf(one, list));
  const isList = one => { while (one?.type === 'MemberExpression' || one?.type === 'ChainExpression') one = one.object || one.expression; return one?.type === 'Identifier' && one.name === list; };
  const isNamed = one => isList(one) && one.property?.name !== 'length';
  const isSet = one => isList(one) || (/Pattern$|^RestElement$/.test(one?.type) && [...(one.elements || []), ...(one.properties || []).map(part => part.value || part), one.left, one.argument].some(isSet));
  const { type, left, argument, id, init, callee } = node; const name = callee?.property?.name ?? callee?.property?.value;
  const isChange = (type === 'AssignmentExpression' && (isSet(left) || isNamed(node.right))) || (/^For(?:Of|In)Statement$/.test(type) && isSet(left)) || (type === 'UpdateExpression' && isList(argument)) || (type === 'UnaryExpression' && node.operator === 'delete' && isList(argument))
    || (type === 'VariableDeclarator' && id.name !== list && isNamed(init)) || (type === 'CallExpression' && CHANGERS.has(name) && (isList(callee.object) || isList(node.arguments[0])));
  return [...(isChange ? [node] : []), ...Object.values(node).flatMap(one => changesOf(one, list))];
}

// The text of a table that asks something: all of it but the values of the named entries of its one module.exports, where those are
// plain data and no other line speaks of them.
function askingPart(source, names) {
  const isPlain = node => (node?.type === 'Literal') || (node?.type === 'TemplateLiteral' && !node.expressions.length) || (node?.type === 'ArrayExpression' && node.elements.every(isPlain))
    || (node?.type === 'ObjectExpression' && node.properties.every(({ computed, value }) => !computed && isPlain(value)));
  const said = []; const tables = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, onToken: said }).body.map(({ expression }) => expression).filter(one => one?.type === 'AssignmentExpression' && /^module\s*\.\s*exports$/.test(source.slice(one.left.start, one.left.end)));
  const values = tables.length !== 1 ? [] : (tables[0].right.properties || []).filter(({ key, computed, value }) => !computed && names.includes(key?.name) && said.filter(one => one.type.label === 'name' && one.value === key.name).length === 1 && isPlain(value)).map(({ value }) => value);
  return values.reduceRight((text, { start, end }) => text.slice(0, start) + text.slice(end), source);
}

// Each character of a text that stands for itself, with the quote it stands in; an escaped one is passed over with its backslash.
function* signs(text) {
  let quote = '';
  for (let at = 0; at < text.length; at += 1) {
    const sign = text[at]; if (sign === '\\' && quote !== "'") { at += 1; continue; }
    const opens = !quote && (sign === "'" || sign === '"'); const closes = quote !== '' && sign === quote;
    yield { at, sign, quote, opens, closes };
    quote = opens ? sign : closes ? '' : quote;
  }
}

// Whether every quote, bracket and group word of a text is closed.
function isWhole(text) {
  const open = []; let word = ''; let inQuote = false;
  const take = piece => { if (CLOSED_BY.has(piece)) open.push(CLOSED_BY.get(piece)); else if (CLOSES.has(piece)) return open.pop() === piece; return true; };
  for (const { sign, quote, opens, closes } of signs(text)) {
    if (opens || quote) { inQuote = !closes; word += "'"; continue; }
    if (!/[\s;|&(){}]/.test(sign)) { word += sign; continue; }
    if (!take(word) || !take(sign)) return false; word = '';
  }
  return take(word) && !inQuote && !open.length;
}

// Where a word, a command or a group starts, outside quotes.
const joints = text => [0, ...[...signs(text)].filter(({ at, sign, quote }) => !quote && /[\s;|&(]/.test(sign) && !/[\s;|&(]/.test(text[at + 1] || ' ')).map(({ at }) => at + 1)];

// The commands of a text, and the runs of them, that stand whole: [from, to].
function commandsOf(text) {
  const starts = [0]; const ends = [text.length];
  for (const { at, sign, quote } of signs(text)) {
    if (quote) continue; else if (/[;|&(){}\n]/.test(sign)) { ends.push(at); if (!CLOSES.has(sign)) starts.push(at + 1); }
    const word = /^(?:if|then|else|do|while|until) /.exec(text.slice(at, at + 6)); if (word && /^[\s;(]?$/.test(text[at - 1] || '')) starts.push(at + word[0].length);
  }
  return starts.flatMap(start => ends.filter(end => end > start).map(end => { const piece = text.slice(start, end); const from = start + piece.length - piece.trimStart().length; return [from, from + piece.trim().length]; })).filter(([from, to]) => to > from && isWhole(text.slice(from, to)));
}

// The quoted scripts of a text: [what stands before, the quote, what stands behind].
const scriptsOf = text => { const found = []; let from = 0; for (const { at, sign, opens, closes } of signs(text)) { if (opens) from = at; if (closes) found.push([text.slice(0, from), sign, text.slice(at + 1)]); } return found; };
const inQuotes = (text, quote) => { const free = [quote, "'", '"'].find(one => !text.includes(one)); return free ? free + text + free : `'${text.replaceAll("'", "'\\''")}'`; };

// Whole numbers below n, the same ones for the same seed on every computer (mulberry32).
function seeded(seed) {
  let state = seed >>> 0; return n => { state = (state + 0x6d2b79f5) >>> 0; let t = Math.imul(state ^ (state >>> 15), state | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) % n; };
}

// Joins cases into new texts in three ways, each of which found a fault the others missed: a beginning before an ending, a form
// in the quotes of another, and a command or two in the place of another. Half the pieces come from the `added` cases or more.
class CaseJoiner {
  #pick; #all; #added;
  constructor({ cases, added, seed }) {
    this.#pick = seeded(seed); this.#all = this.#cut(cases); const own = this.#cut(added);
    if (!this.#all.places.length) throw new Error('no case is a whole command, so none can be joined');
    this.#added = Object.fromEntries(Object.entries(own).map(([kind, list]) => [kind, list.length ? list : this.#all[kind]]));
  }
  #cut(cases) {
    const once = list => [...new Set(list)]; const cuts = cases.flatMap(text => joints(text).map(at => [text.slice(0, at), text.slice(at)])); const places = cases.map(text => [text, commandsOf(text)]).filter(([, commands]) => commands.length);
    return { beginnings: once(cuts.map(([begin]) => begin)), endings: once(cuts.map(([, end]) => end).filter(Boolean)), scripts: cases.flatMap(scriptsOf), places, commands: once(places.flatMap(([text, commands]) => commands.map(([from, to]) => text.slice(from, to)))).filter(text => text.length < LONGEST.command) };
  }
  #one(list) { return list[this.#pick(list.length)]; }
  #swap([text, commands], pool) { const [from, to] = this.#one(commands); return text.slice(0, from) + this.#one(pool.commands) + text.slice(to); }
  #text() {
    const [left, right] = this.#pick(2) ? [this.#added, this.#all] : [this.#all, this.#added]; const way = this.#pick(4);
    if (way === 0) return this.#one(left.beginnings) + this.#one(right.endings);
    if (way === 1 && left.scripts.length) { const [before, quote, behind] = this.#one(left.scripts); return before + inQuotes(this.#one(right.endings), quote) + behind; }
    const swapped = this.#swap(this.#one(left.places), right); if (way < 3) return swapped;
    const commands = commandsOf(swapped); return commands.length ? this.#swap([swapped, commands], this.#all) : swapped;
  }
  // Each beginning in its plainest form, with a bare X behind it.
  plain() { return this.#all.beginnings.map(begin => `${begin}X`).filter(isWhole); }
  // All of `first`, as they stand, then joined texts that are whole and have an X, up to `count`. Too few is an error, never a shorter run.
  draw(count, first = []) {
    const texts = new Set(first);
    for (let tries = 0; texts.size < count; tries += 1) {
      if (tries === count * DRAWS_PER_TEXT) throw new Error(`these cases gave only ${texts.size} different texts of the ${count} to read; ask for fewer with --texts, or add cases`);
      const text = this.#text(); if (text.length < LONGEST.text && hasX(text) && isWhole(text)) texts.add(text);
    }
    return [...texts];
  }
}

// What is read for each kind of command: `first`, each case's beginning with a bare X, then as many joined texts as its number says
// from main's own cases (`known`), drawn as if no case were new, and, where some are `added`, as many more that join those with all.
class CaseShares {
  #old = []; #main; #start; #added;
  constructor({ known, cases, added, first, seed }) {
    const old = known.filter(hasX); if (old.length) { this.#main = new CaseJoiner({ cases: old, added: [], seed }); this.#old = [...new Set([...known, ...this.#main.plain()])]; }
    if (added.length) this.#added = new CaseJoiner({ cases, added, seed }); this.#start = [...new Set([...first, ...this.#old, ...(this.#added?.plain() || [])])];
  }
  // The texts of each kind, in the order of their `counts`. Each share is drawn in two rounds, one that fills each number with the cases
  // counted in and one for the rest, so that more cases take nothing out of what the same seed read before.
  draw(counts) {
    const share = (joiner, start, beside) => { const rounds = counts.map(count => joiner.draw(count, start)); return counts.map((count, at) => joiner.draw(beside[at].length + count, [...beside[at], ...rounds[at]])); };
    const old = this.#main ? share(this.#main, this.#old, counts.map(() => this.#old)) : counts.map(() => []); const both = old.map(texts => [...new Set([...this.#start, ...texts])]);
    return this.#added ? share(this.#added, this.#start, both) : both;
  }
}

// `text` without the runs of words, single words and pairs of brackets or quotes that `isLost` does not need.
function shrink(text, isLost) {
  let words = text.match(/\s+|[^\s;|&(){}<>'"]+|[<>]+|./gs); const holds = list => { const shorter = list.join(''); return hasX(shorter) && isWhole(shorter) && isLost(shorter); };
  const pass = size => { const before = words.length; for (let at = 0; at + size <= words.length;) { const shorter = [...words.slice(0, at), ...words.slice(at + size)]; if (holds(shorter)) words = shorter; else at += 1; } return words.length < before; };
  const unpair = () => {
    for (const [from, opens] of words.entries()) if (/^[({'"]$/.test(opens)) for (let to = from + 1; to < words.length; to += 1) {
      const shorter = words.filter((word, at) => at !== from && at !== to); if (words[to] === (CLOSED_BY.get(opens) || opens) && holds(shorter)) { words = shorter; return true; }
    }
    return false;
  };
  // Until nothing more goes, so that a shortened text asked again stays as it is.
  for (let before = 0; before !== words.length;) { before = words.length; for (let size = before >> 1; size > 1; size >>= 1) pass(size); while (pass(1) || unpair()); }
  return words.join('').trim();
}

module.exports = Object.freeze({ askingPart, CaseJoiner, CaseShares, hasX, isWhole, readCases, shrink });
