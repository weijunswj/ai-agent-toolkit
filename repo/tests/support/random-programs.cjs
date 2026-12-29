'use strict';

// Random programs for the reader of the hook graph (repo/scripts/toolkit-js-tokens.cjs), from a fixed seed, so a run can be
// repeated. Their grammar prefers the places where a word, a slash or a brace changes its meaning: any word of the language as
// a name, a member or a label, class fields with and without a value, every part of a `for`, every form of import and export,
// and a comment or a line end between any two words. A second maker has no grammar to share a mistake with the reader: it puts a few
// tokens picked blindly before a load that a wrong reading hides. Most of what they make is no JavaScript: `judged` keeps what a real parser
// and Node both take, and says which files it loads and where its patterns stand. No program is run.
// Node 22 does not know `using`: where the Node that runs the test does not, the parser alone judges a program that declares with it.
const acorn = require('acorn');
const vm = require('node:vm');

const WORDS = ['break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch',
  'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'await', 'let', 'static', 'async', 'get', 'set', 'of', 'as', 'from', 'a'];
// Each rule lists its forms, and each form its parts with a blank between: a part that names a rule is made from it, `LINE` is a
// line end, `async_` and `await_` stand on the line of what follows them, `Load` a load with a target of its own, `New` a name of its own, `Word` any of WORDS,
// and all else is itself. The first form of a rule is the one that ends it.
const RULES = {
  Statement: ['Value ;', 'Value LINE', 'Quote ;', 'Quote ;', 'Block', 'Block', 'if ( Value ) Statement', 'if ( Value ) Statement else Statement', 'Loop', 'Loop', 'Loop', 'do Statement while ( Value ) ;', 'with ( a ) Statement', 'switch ( Value ) { case Value : Statement default : Statement }',
    'try Block catch Block finally Block', 'Label : Statement', 'for ( ; ; ) { Leave }', 'Function', 'class Class', 'class Class', 'class await { Member }', 'throw Value ;', 'Raised / Value ; Load ;', 'debugger LINE', 'Declared ;', 'Declared LINE', 'let New = Value , New LINE'],
  Block: ['{ }', '{ Statement }', '{ Statement Statement }', '{ Load LINE { } }', '{ a : { } Quote ; Load ; }'],
  Leave: ['break LINE Statement', 'continue LINE Statement', 'break ;'],
  Label: ['a', 'of', 'async', 'get', 'yield', 'await'],
  Loop: ['for ( Value ; Value ; Value ) Statement', 'for ( ; Value ; ) Statement', 'for ( let New = Value ; ; Value ) Statement', 'for ( const New of List ) Statement', 'for ( const of of List ) Statement', 'for ( const { New } of List ) Statement', 'for ( let [ New ] of List ) Statement', 'for ( var { Word : New = Value } of List ) Statement',
    'for ( a . Word of List ) Statement', 'for ( const New in Value ) Statement', 'while ( Value ) Statement', 'async_function New ( ) { for await ( const New of List ) Statement }', 'async_function New ( ) { for ( await_using of of List ) Statement }'],
  List: ['[ Value ]', "/'/", '/`/', 'Quote', 'Value'],
  Declared: ['let New', 'var New = Value', 'const New = Value', 'const { Word : New , Word : { Word : New = Value } } = Value', 'const { Word : New = Value , New } = Value'],
  Function: ['function New ( ) Body', 'function * New ( ) Body', 'async_function New ( ) Body'],
  Body: ['{ }', '{ Statement }', '{ return Value ; }', '{ return LINE Statement }', '{ Load LINE { } }', '{ Quote ; Load }', '{ a : { } Quote ; Load ; }'],
  Class: ['Called { Member }', 'Called { Member Member Member }', 'Called extends Value { Member Member }'],
  Called: ['New', 'New', 'New', 'of', 'await', 'async', 'get'],
  Key: ['Word', 'Word', 'Word', 'Word', '# New', "'function'", '5', '[ Value ]'],
  Member: ['Key ;', 'Key LINE', 'Key = Value ;', 'Key = Value LINE', 'static Key = Value ;', 'static Key = Value LINE', 'Method', 'Method', 'static Method', 'static Block', 'static Key = ( ) => Body LINE Key LINE', 'static Key = ( ) => Body LINE static class = Value ;'],
  Method: ['Key ( ) Body', 'get Key ( ) Body', 'set Key ( New ) Body', '* Key ( ) Body', 'async_Key ( ) Body'],
  Entry: ['Word : Value', 'Method', '... Value', 'a', '[ Value ] : Value'],
  Name: ['a', 'b', 'of', 'get', 'set', 'async', 'static', '\u00e9in', '\\u0061', 'from', 'as', 'await', 'yield', 'let'],
  Quote: ["/'/ . test ( Value )", '/`/ . test ( Value )', "/[/']/ . Word", "/'/ / Value"],
  Value: ['a', 'Load', 'Load', 'Name', 'Name', '1', '1.. Word', "'function'", 'Quote', 'Value / Value', 'Value / Value', 'Value . Word', 'a ?. a', '{ } / Value', '{ Entry , Entry }', '{ Entry }', '( Value )', '[ Value , Value ]', 'Value ? Value : Value', 'Value Join Value', 'Before Value', 'a ++', '( a ) --',
    'function ( ) Body', 'function New ( ) Body', 'function * ( ) Body', 'async_function ( ) Body', 'class { Member }', 'class Class', 'class extends Value { Member Member }', '( ) => Body', '( ) => Value', 'a ( Value )', '`${ Value }`', "`'${ Value }${ Value }`", 'a = Value', 'async_function ( ) { ( class Called { } , await Quote , Value ) }'],
  Raised: ['a ++', 'a --', '( a ) ++', 'a . Word ++', 'yield ++', 'await --'],
  Join: ['in', 'instanceof', ',', '+', '&&', '??', '<'],
  Before: ['typeof', 'void', 'delete', 'new', '!', '-', '++'],
  Module: ["import 'x' End", "import New from 'x' End", "import * as New from 'x' End", "import { Word as New } from 'x' End", "import New from 'x' with { type : 'json' } End", "export * from 'x' End", "export * as Word from 'x' End", "export { Word as Word } from 'x' End", 'export { a as Word } End',
    'export default Value ;', 'export default function ( ) Body', 'export default class { Member }', 'export default class Class', 'export const New = Value ;', 'export Function', 'export class Class', 'await Value ;'],
  End: [';', 'LINE'],
};
const GAPS = ['', '', '\n', '/*c*/', '/*\n*/', " // c'\n", '\u2028'];

// Picks that a seed repeats.
function dice(seed) {
  let state = seed;
  const below = n => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % n; };
  return { below, pick: list => list[below(list.length)] };
}

// A maker that starts from `seed`: `program({ module })` is the text of one.
function maker(seed) {
  const { below, pick } = dice(seed);
  let made = 0;
  const parts = [];
  const add = (part, depth) => {
    if (part === 'Load') parts.push(pick(['require', 'require', 'import']), '(', `'./t${made++}.cjs'`, ')');
    else if (part === 'New') parts.push(`n${made++}`);
    else if (part === 'Word') parts.push(pick(WORDS));
    else if (/^(?:async|await)_/.test(part)) { const at = parts.length; add(part.slice(6), depth); parts[at] = `${part.slice(0, 5)} ${parts[at]}`; }
    else if (part === 'LINE') parts.push('\n');
    else if (RULES[part]) for (const next of (depth > 0 ? pick(RULES[part]) : RULES[part][0]).split(' ')) add(next, depth - 1);
    else parts.push(part);
  };
  const WORD_END = /[\w$\u00e9]$/;
  const WORD_START = /^[\w$\\\u00e9]/;
  return {
    program({ module }) {
      made = 0;
      parts.length = 0;
      for (let n = 1 + below(3); n > 0; n -= 1) add(module && below(2) ? 'Module' : 'Statement', 5);
      // What is left open swallows this one.
      add('Load', 0);
      return parts.reduce((text, part) => {
        const gap = below(4) ? ' ' : pick(GAPS);
        return text + (gap === '' && WORD_END.test(text) && WORD_START.test(part) ? ' ' : gap) + part;
      }, '');
    },
  };
}

// The maker with no grammar: `program()` is a frame, up to four tokens and an ending with one load, a blank or a line end between.
const TOKENS = [...WORDS, 'using', ...['{', '}', '(', ')', '[', ']', ';', ',', ':', '?', '=>', '=', '.', '?.', '...', '++', '--', '*', '!', '#p', '\n', '\n', '\n'],
  ...['a', '1', "'x'", '`x`', '`${a}`', '/x/', '{}', '()', '[]', '{ a }', '{ a: 1 }', '(a)', '() => {}', 'async () => {}', 'class {}', 'class of {}', 'class await {}', 'function () {}', 'function f() {}', 'async function () {}', '= 1', '= () => {}', '= a', '= class {}', 'm() {}', 'if (a)', 'for (;;)', 'while (a)', 'x:', 'let a', 'var a', 'await using of']];
const ONE = "require('./t0.cjs')";
const ENDINGS = {
  statement: [`/'/.x; ${ONE}`, `/ 2; ${ONE}; a / 1`, `{ ${ONE}\n{} }`, `{} /'/.x; ${ONE}`, `class C { m() { ${ONE}\n{} } }`, `z\n/'/.x; ${ONE}`, `++/'/.x; ${ONE}`, `++ / 2; ${ONE}; a / 1`],
  value: [`/'/.x, ${ONE}`, `/ 2, ${ONE}, a / 1`, `{} / 2, ${ONE}, a / 1`, `class {} / 2, ${ONE}, a / 1`, `{ class() { ${ONE}\n{} } }`, `class { static x = /'/; static y = ${ONE} }`, `await /'/.x, ${ONE}`],
  member: [`b() { ${ONE}\n{} }`, `class() { ${ONE}\n{} }`, `static { ${ONE}\n{} }`, `= /'/; static q = ${ONE}`, `static b = /'/; static q = ${ONE}`, `class = 1\nb() { throw /'/; ${ONE} }`, `b = {} / 2; c = ${ONE}; d = a / 1`],
  loop: [`of /'/) { ${ONE} }`, `of {} / 2) ${ONE}; a / 1`, `; {} / 2;) ${ONE}; a / 1`, `in /'/) { ${ONE} }`, `) /'/.x; ${ONE}`],
};
const FRAMES = [['', 'statement', ''], ['async function f() { ', 'statement', ' }'], ['function* g() { ', 'statement', ' }'], ['switch (a) { case 1: ', 'statement', ' }'], ['(', 'value', ')'], ['async function f() { (', 'value', ') }'], ['x = `${', 'value', '}`'], ['x = { a: ', 'value', ' }'],
  ['class A { ', 'member', ' }'], ['class A { ', 'member', ' }'], ['class A { static a = ', 'member', ' }'], ['class A { static a = () => {}\n', 'member', ' }'], ['for (', 'loop', ''], ['for (let ', 'loop', ''], ['async function f() { for await (', 'loop', ' }'], ['async function f() { for (await using ', 'loop', ' }']];
function blindMaker(seed) {
  const { below, pick } = dice(seed);
  return {
    program() {
      const [open, ending, close] = pick(FRAMES);
      let text = open;
      for (let n = 1 + below(4); n > 0; n -= 1) text += pick(TOKENS) + (below(5) ? ' ' : '\n');
      return text + pick(ENDINGS[ending]) + close;
    },
  };
}

// The parser tells a pattern from a division by the token before it, and takes the wrong one behind the body of an `async function`
// that is a value and behind a word such as `in` or `of` after `?.`; Node reads both as the language does. Here it is told what stands there.
// It still takes the wrong one behind a variable named of that follows `export default class {}`.
class Parser extends acorn.Parser {
  #last = { type: null, value: null, before: null };
  updateContext(previous) {
    const { type, value, before } = this.#last;
    let seen = previous;
    if ((this.type.keyword || this.type === acorn.tokTypes.name) && previous === acorn.tokTypes.questionDot) seen = acorn.tokTypes.dot;
    if (this.type === acorn.tokTypes._function && type === previous && value === 'async' && !acorn.lineBreak.test(this.input.slice(this.lastTokEnd, this.start))) seen = before;
    super.updateContext(seen);
    this.#last = { type: this.type, value: this.value, before: seen };
  }
}

const compiles = text => { try { return Boolean(new vm.Script(text)); } catch { return false; } };

// What a program is, or null when it is none: `loads` (the files it loads), `patterns` (where each stands), and `parserAlone` (this Node
// cannot say, as it does not know `using`). `node` says whether Node takes a text.
function judged(text, { module, node = compiles }) {
  const patterns = [];
  const loads = new Set();
  let tree;
  let using = false;
  try {
    tree = Parser.parse(text, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', onToken: token => { if (token.type.label === 'regexp') patterns.push(token.start); } });
  } catch { return null; }
  const visit = node => {
    if (node === null || typeof node !== 'object') return;
    const from = node.callee?.name === 'require' ? node.arguments[0] : node.type === 'ImportExpression' ? node.source : null;
    if (typeof from?.value === 'string') loads.add(from.value);
    if (node.type === 'VariableDeclaration' && node.kind.endsWith('using')) using = true;
    Object.values(node).forEach(visit);
  };
  visit(tree);
  const parserAlone = !module && !node(text);
  if (parserAlone && (!using || node('{ using a = null; }'))) return null;
  return { loads: [...loads], patterns, parserAlone };
}

module.exports = { blindMaker, judged, maker };
