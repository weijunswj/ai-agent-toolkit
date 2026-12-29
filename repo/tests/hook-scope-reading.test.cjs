'use strict';

// How the hook scope check reads the text of a script (repo/scripts/toolkit-js-tokens.cjs, below the walk of
// repo/scripts/toolkit-hook-graph.cjs): what each line end, word, brace and slash is, what random programs show, and the net that
// flags what a misread slash could hide. Which loads and launches the walk follows is in hook-scope-graph.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const hostile = require('./support/hostile-inputs.cjs');
const randomPrograms = require('./support/random-programs.cjs');
const { TreeReader, edgesOf } = require('../scripts/toolkit-hook-graph.cjs');
const { tokenize } = require('../scripts/toolkit-js-tokens.cjs');
const { ROOT, has, row, sharedLib, tempRoot, write } = require('./support/hook-scope-fixture.cjs');

// Where a line ends in a script, by name. Node ends a `//` comment and the `#!` line at each of them.
const LINE_ENDS = { 'line feed': '\n', 'carriage return': '\r', 'CR LF': '\r\n', 'line separator': String.fromCharCode(0x2028), 'paragraph separator': String.fromCharCode(0x2029) };
const LOAD = "require('./t.cjs')";
// What Node loads when it runs `source`, or the name of its error: each row below holds what Node does, not what somebody thinks it does.
const loadedByNode = source => {
  const loads = [];
  try { require('node:vm').runInNewContext(source, { require: name => loads.push(name) }); } catch (error) { return error.name; }
  return loads;
};
// What the walk says of `source` as a.cjs: 'followed' (an edge to t.cjs), 'flagged' (a load or a start it cannot follow) or 'missed'.
const walkOver = (t, name) => {
  const root = tempRoot(t, name);
  for (const file of ['a', 't']) write(root, `repo/scripts/${file}.cjs`, "'use strict';\n");
  return source => {
    const { loads, spawned, unresolved, unresolvedSpawns } = edgesOf(new TreeReader(root), 'repo/scripts/a.cjs', source);
    return [...loads, ...spawned].includes('repo/scripts/t.cjs') ? 'followed' : unresolved.length + unresolvedSpawns.length ? 'flagged' : 'missed';
  };
};

test('a load behind any line end that Node knows is found, after a comment, a #! line, a quoted text and a division', async t => {
  const seen = walkOver(t, 'line-ends');
  const FORMS = {
    'a // comment': end => `// why${end}${LOAD};`,
    'a comment after a block comment': end => `/* why */ // more${end}${LOAD};`,
    'the #! line': end => `#!/usr/bin/env node${end}${LOAD};`,
    'a division, its slash the last one of the line': end => `let n = 1; n++ / 2${end}${LOAD};`,
    'a quoted text that goes on in the next line': end => `const a = 'x\\${end}y'; ${LOAD};`,
    'its own path, that goes on in the next line': end => `require('\\${end}./t.cjs');`,
    'white space in the call': end => `require${end}(${end}'./t.cjs'${end});`,
  };
  for (const [form, make] of Object.entries(FORMS)) for (const [name, end] of Object.entries(LINE_ENDS)) {
    await t.test(`${form}: ${name}`, () => {
      assert.deepEqual(loadedByNode(make(end)), ['./t.cjs'], 'Node runs it');
      assert.equal(seen(make(end)), 'followed');
    });
  }
  // The other way round: what is behind a line end that ends nothing there stays a text or a comment.
  for (const [name, end] of Object.entries(LINE_ENDS)) {
    assert.equal(seen(`/* why${end}${LOAD} */`), 'missed', `a block comment goes on: ${name}`);
    assert.equal(seen(`const a = \`x${end}${LOAD}\`;`), 'missed', `so does a template: ${name}`);
  }
  for (const name of ['line separator', 'paragraph separator']) assert.equal(seen(`const a = "x${LINE_ENDS[name]}${LOAD}";`), 'missed', `and a quoted text: ${name}`);
});

test('the scope check names a file that a hook loads behind a lone carriage return', t => {
  for (const [name, end] of Object.entries(LINE_ENDS)) {
    has(sharedLib(t, `'use strict';\n// why${end}require('./more.cjs');\n`)(), /lib\.cjs: require\('\.\/more\.cjs'\) finds no file/, name);
  }
});

// The break list of the reader's line ends (repo/scripts/toolkit-js-tokens.cjs): each place that skips something or takes two
// things as the same, with inputs that meet its condition and must still be found. [place, input, on main, source]; the
// right answer of each is that the walk follows the load whenever Node runs it. In every break list a load that is only flagged
// counts as lost where the reader can tell: else the net under it (Shadow) would hide what the reader takes wrongly.
test('break list of the line ends: what Node loads is never missed', async t => {
  const seen = walkOver(t, 'break-list');
  const { 'carriage return': CR, 'CR LF': CRLF, 'line separator': LS, 'paragraph separator': PS } = LINE_ENDS;
  const COMMENT = 'a comment ends at a line end (lineEndAt)';
  const HASH = 'the #! line ends at a line end';
  const QUOTE = 'a quoted text goes on past a Unicode line end, and a line end behind a backslash is no part of it';
  const VALUE = 'a slash behind a value divides (slash)';
  const SLASH = 'a slash whose pattern does not close on its line divides (patternEnd)';
  const ESCAPED = 'a character behind a backslash ends no pattern and no template';
  const ONCE = 'a place from which no pattern closed is not tried again (unclosed)';
  const RETURN = 'a line end after return opens a block (ENDS_AT_LINE_END)';
  const YIELD = 'so does one after yield, and Node runs that block';
  const RAISED = 'a slash behind a ++ that belongs to what follows it opens a pattern (raised)';
  const NAME = 'a word behind a . or a # is a name (isName)';
  const MODULE = 'a pattern can stand behind export default (BEFORE_OPERAND)';
  const HOLE = 'the first slash in a ${...} opens a pattern (enterHole)';
  const ROWS = [
    [COMMENT, 'plain', 'missed', `// why${CR}${LOAD}`],
    [COMMENT, 'a second comment behind it', 'missed', `// why${CR}// more${LS}${LOAD}`],
    [COMMENT, 'a block comment opens in it', 'missed', `// /*${PS}${LOAD}`],
    [COMMENT, 'a quote opens in it', 'missed', `// it's${CR}${LOAD}`],
    [HASH, 'plain', 'missed', `#!/usr/bin/env node${CR}${LOAD}`],
    [HASH, 'a comment behind it', 'missed', `#!/usr/bin/env node${CR}// why${CR}${LOAD}`],
    [HASH, 'a quote in it', 'missed', `#!/usr/bin/env -S node 'x${LS}${LOAD}`],
    [HASH, 'nothing in it', 'missed', `#!${PS}${LOAD}`],
    [QUOTE, 'a Unicode line end and then a load', 'followed', `const a = 'x${LS}y'; ${LOAD}`],
    [QUOTE, 'CR LF behind a backslash', 'missed', `const a = 'x\\${CRLF}y'; ${LOAD}`],
    [QUOTE, 'two of them', 'missed', `const a = 'x\\${CRLF}\\${CRLF}y'; ${LOAD}`],
    [QUOTE, 'a backslash of its own before the end', 'followed', `const a = 'x\\\\'${CR}; ${LOAD}`],
    [VALUE, 'plain', 'missed', `let n = 1; n++ / 2; ${LOAD}`],
    [VALUE, 'a second division behind it', 'followed', `let n = 1; n-- / 2 / 2; ${LOAD}`],
    [VALUE, 'a name that is also a word of the language', 'missed', `const o = { in: 4 }; o.in / 2; ${LOAD}`],
    [VALUE, 'a pattern with a quote in it, raised by one', 'followed', `++/'/.lastIndex; ${LOAD}`],
    [SLASH, 'plain, with a line feed', 'missed', `const of = 4; of / 2\n${LOAD}`],
    [SLASH, 'the text of the next line has a slash too', 'missed', `const of = 4; of / 2${CR}${LOAD} / 2`],
    [SLASH, 'a list opens behind it', 'missed', `const of = 4; of / [2]${LS}${LOAD}`],
    [SLASH, 'a quoted text opens behind it', 'missed', `const of = 4; of / 'a\\${CRLF}'; ${LOAD}`],
    [ESCAPED, 'a slash in a pattern', 'followed', `/\\/'/.test(''); ${LOAD}`],
    [ESCAPED, 'a [ in a pattern', 'followed', `/\\['/.test(''); ${LOAD}`],
    [ESCAPED, 'a backtick in a template', 'followed', `\`\\\`'\`; ${LOAD}`],
    [ESCAPED, 'a ${ in a template', 'followed', `\`\\\${'$'}{'\`; ${LOAD}`],
    [ONCE, 'a pattern that closes behind one that does not', 'followed', `const of = 4; of / [2]; /[/]'/.test('') || ${LOAD}`],
    [ONCE, 'two divisions on two lines', 'followed', `const of = 4; of / 2\nof / 2\n${LOAD}`],
    [ONCE, 'a pattern with a quote in it on the next line', 'missed', `const of = 4; of / 2;\n/'/.test(''); ${LOAD}`],
    [ONCE, 'the text ends behind it', 'followed', `${LOAD}; const of = 4; of / 2`],
    ...Object.entries(LINE_ENDS).flatMap(([name, end]) => [
      [RETURN, `a call and a block in it, behind return: ${name}`, 'followed', `(() => { return${end}{ ${LOAD}\n{} } })`],
      [YIELD, `the same behind yield: ${name}`, 'followed', `[...(function* () { yield${end}{ ${LOAD}\n{} } })()]`],
    ]),
    [YIELD, 'a line comment between them', 'missed', `[...(function* () { yield // why${CR}{ ${LOAD}\n{} } })()]`],
    [YIELD, 'a comment over two lines between them', 'followed', `[...(function* () { yield /* a${LS}b */ { ${LOAD}\n{} } })()]`],
    [YIELD, 'no line end between them', 'followed', `[...(function* () { yield { a: ${LOAD} } })()]`],
    // What stands before the `++`, and behind the pattern where it stands in a `${...}`. Each is asked with `--` too.
    ...[
      ...Object.entries(LINE_ENDS).map(([name, end]) => [`a name and a line end: ${name}`, `n${end}`]),
      ['a number', '1\n'], ['a quoted text', '"x"\n'], ['a template', '`x`\n'], ['a pattern', '/x/\n'], ['a call', 'String()\n'], ['a list', '[1]\n'],
      ['a condition', 'if (n) '], ['a block', '{} '], ['a word of the language', 'typeof '], ['a sign', '- '], ['o?.in', 'o?.in\n'],
      ['a line comment', 'n // why\n'], ['a block comment over two lines', 'n /* a\nb */ '], ['another ++', 'n++\n'], ['another -- two lines up', 'n--\n\n'],
      ['nothing: the first ${...}', 'n + `${', '}`'], ['nothing: a ${...} behind a value', '`${n}${', '}`'],
    ].flatMap(([what, before, after = '']) => ['++', '--'].map(raise => [RAISED, `${raise} behind ${what}`, 'followed', `let n = 1; const o = { in: 4 }; ${before}${raise}/'/.lastIndex${after}; ${LOAD}`])),
    ...[
      ['a name', 'n++', 'missed'], ['a member', 'o.a--', 'missed'], ['a member in brackets', "o['a']++", 'missed'], ['a sign and a name', '-n--', 'missed'], ['a comment and ++', 'n /* why */ ++', 'missed'],
      ['++ and a comment over two lines', 'n++ /* a\nb */', 'missed'], ['o?.in', 'o?.in', 'missed'], ['a number', '1', 'followed'], ['a template', '`x`', 'followed'], ['a value in brackets', '(n)', 'followed'],
    ].map(([what, value, main]) => [VALUE, `a real division behind ${what}`, main, `let n = 1; const o = { in: 4, a: 1 }; ${value} / 2; ${LOAD}`]),
    [NAME, 'a private field, the load behind it on its line', 'followed', `class A { static #default = 4; static { this.#default / 2; ${LOAD}; } }`],
    [NAME, 'the same in a method, the load behind the class', 'followed', `class A { #default = 4; half() { return this.#default / 2; } } ${LOAD}`],
    [NAME, 'a backtick in the comment behind it', 'followed', `class A { #default = 4; half() { return this.#default / 2; // a \` here\n } }\n${LOAD}`],
    [NAME, 'a private class before a block with a call and a block', 'missed', `class A { static #class = 4; static { this.#class\n{ ${LOAD}\n{} } } }`],
    [NAME, 'a text that is a dot, before the word itself', 'followed', `'.' in /'/; ${LOAD}`],
    [NAME, 'a text that is a #, before the word itself', 'followed', `'#' in /'/; ${LOAD}`],
    [NAME, 'a template that is a #, before the word itself', 'followed', `\`#\` in /'/; ${LOAD}`],
    [MODULE, 'plain', 'missed', `export default /'/.test(''); ${LOAD}`],
    [MODULE, 'raised by one', 'followed', `export default ++/'/.lastIndex; ${LOAD}`],
    [HOLE, 'plain: behind a value', 'missed', `let n = 1; \`\${n}\${/'/.test('')}\`; ${LOAD}`],
    [HOLE, 'behind the name that takes the template', 'missed', `String.raw\`\${/'/.test('')}\`; ${LOAD}`],
    [HOLE, 'in a template in a ${...}', 'missed', `\`\${\`\${1}\${/"/.test('')}\`}\`; ${LOAD}`],
    [HOLE, 'a real division in it', 'followed', `let n = 4; \`\${n / 2}\${n / 2}\`; ${LOAD}`],
    [HOLE, 'a real division behind a template in it', 'followed', `\`\${\`\${4}\` / 2}\`; ${LOAD}`],
  ];
  for (const [place, input, main, source] of ROWS) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      // Nothing runs behind a return, and the walk lists that load too. A module is no script that this can run.
      if (![RETURN, MODULE].includes(place)) assert.deepEqual(loadedByNode(source), ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), 'followed');
    });
  }
});

// Each word that can stand before a pattern, as a name. [role, on main, source]; main found only #default in 'some'.
test('a word of the language that is only a name is read as one, wherever a name can stand', async t => {
  const seen = walkOver(t, 'names');
  const WORDS = ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'do', 'else', 'yield', 'await'];
  const inClass = (word, body) => `class A { static #${word} = 4; static { ${body} } }`;
  for (const [role, main, make] of [
    ['a member', 'some', word => `const o = { ${word}: 4 }; o.${word} / 2; ${LOAD}`],
    ['a member behind ?.', 'some', word => `const o = { ${word}: 4 }; o?.${word} / 2; ${LOAD}`],
    ['a member, raised', 'missed', word => `const o = { ${word}: 4 }; o.${word}++ / 2; ${LOAD}`],
    ['a member before a block with a call and a block', 'some', word => `const o = { ${word}: 4 }; o.${word}\n{ ${LOAD}\n{} }`],
    ['a private field', 'some', word => inClass(word, `this.#${word} / 2; ${LOAD}`)],
    ['a private field behind ?.', 'some', word => inClass(word, `this?.#${word} / 2; ${LOAD}`)],
    ['a private field, raised', 'missed', word => inClass(word, `this.#${word}++ / 2; ${LOAD}`)],
    ['a private field, and a raised pattern on the next line', 'followed', word => inClass(word, `this.#${word}\n++/'/.lastIndex; ${LOAD}`)],
    ['a private field before a block with a call and a block', 'some', word => inClass(word, `this.#${word}\n{ ${LOAD}\n{} }`)],
    ['a private name that is asked for in a pattern', 'followed', word => inClass(word, `#${word} in /'/; ${LOAD}`)],
    ['a key', 'followed', word => `const o = { ${word}: /'/, b: 4 / 2 }; ${LOAD}`],
    ['a method', 'followed', word => `const o = { ${word}() { return /'/; } }; ${LOAD}`],
    ['a class field', 'followed', word => `class A { static ${word} = /'/; } ${LOAD}`],
  ]) {
    await t.test(`${role} (main: ${main})`, () => {
      for (const word of WORDS) {
        assert.deepEqual(loadedByNode(make(word)), ['./t.cjs'], `Node runs it: ${word}`);
        assert.equal(seen(make(word)), 'followed', word);
      }
    });
  }
  // The other way round: a method of that name loads nothing, whatever the class grows from.
  for (const [base, main] of [['class', 'missed'], ['in', 'missed'], ['base', 'flagged']]) {
    await t.test(`a class that extends this.#${base}, with a method named require (main: ${main})`, () => {
      const source = `class A { static #${base} = Object; static make() { return class extends this.#${base} { require(x) { return x; } }; } } A.make();`;
      assert.deepEqual(loadedByNode(source), []);
      assert.equal(seen(source), 'missed');
    });
  }
  await t.test('a label (main: followed)', () => {
    for (const word of ['of', 'yield', 'await']) { const source = `${word}: /'/; ${LOAD}`; assert.deepEqual(loadedByNode(source), ['./t.cjs'], word); assert.notEqual(seen(source), 'missed', word); }
  });
});

// The break list of what a word or a brace is (Places in repo/scripts/toolkit-js-tokens.cjs, and isMark and isWord in the walk):
// each place that takes one for a method, a member or a body, with what must still be found. [place, input, on main, source, whether
// Node can say what the text loads: it runs an import as the same call of require, and a setting loads nothing by itself].
const PRELOAD = "{ execArgv: ['-r', './t.cjs'] }";
test('break list of words and braces: a text, a name or a block is never taken for what it only spells', async t => {
  const seen = walkOver(t, 'words');
  const WORD = 'a name behind the word function is no call (isWord)';
  const DOT = 'an import behind a dot is a method (isMark)';
  const FIELD = 'a word where a member has its name is a name (Places)';
  const OBJECT = 'a call before a block in an object or a class is a method (Places)';
  const HOLE = 'a brace first in a ${...} opens an object, whatever stands before it (Places)';
  const field = (name, method, call) => `class A { ${name}\n${method} { ${LOAD}\n{} } static { ${call} } }`;
  for (const [place, input, main, source, asked = true] of [
    [WORD, 'plain: a text', 'missed', `const x = 1; const callable = typeof x === 'function'\n${LOAD}`],
    [WORD, 'an import behind it', 'missed', "const x = 1; const callable = typeof x === 'function'\nimport('./t.cjs')"],
    [WORD, 'a start behind it', 'missed', "const { fork } = require('node:child_process'); const kind = 'function'\nfork('./t.cjs')", false],
    [WORD, 'a template', 'missed', `const kind = \`function\`\n${LOAD}`],
    [WORD, 'a member', 'missed', `const o = { function: 1 }; const z = o.function\n${LOAD}`],
    [WORD, 'a member behind ?.', 'missed', `const o = { function: 1 }; const z = o?.function\n${LOAD}`],
    [WORD, 'a private field', 'missed', `class A { static #function = 1; static { this.#function\n${LOAD} } }`],
    [WORD, 'a second text on the line between', 'missed', `const a = 'function' /* function */\n${LOAD}`],
    ...[['a {', '/{/'], ['an arrow', '/=>/']].map(([what, pattern]) => [WORD, `a pattern that spells ${what}, behind an object that hands a start on`, 'flagged', `const { fork } = require('node:child_process'); if ({ fork }) ${pattern}.test('')`, false]),
    ...[['a {', "f({ fork })\n'{'"], ['an arrow', "f({ fork })\n'=>'"], ['a =', "o = { fork }\n'='"]].map(([what, source]) => [WORD, `a text that spells ${what}, on the line behind such an object`, 'missed', `const { fork } = require('node:child_process'); ${source}.length`, false]),
    [DOT, 'plain: a text', 'missed', "const z = '.'\nimport('./t.cjs')"],
    [DOT, 'a text that is ?.', 'missed', "const z = '?.'\nimport('./t.cjs')"],
    [DOT, 'a template', 'missed', "const z = `.`\nimport('./t.cjs')"],
    [DOT, 'a second import behind it', 'followed', "const z = '.'\nimport('./t.cjs'), import('./t.cjs')"],
    [FIELD, 'a field named class before a private method', 'missed', field('class', '#m()', 'new A().#m()')],
    [FIELD, 'the same before a plain method', 'missed', field('class', 'm()', 'new A().m()')],
    [FIELD, 'a static field of that name before a static block', 'missed', field('static class', 'static', '')],
    [FIELD, 'a field of that name before a getter', 'missed', field('class', 'get m()', 'new A().m')],
    [FIELD, 'two of them', 'followed', field('class; class', '*m()', '[...new A().m()]')],
    [FIELD, 'a method named class', 'missed', field('', 'class()', 'new A().class()')],
    [FIELD, 'a generator named class', 'missed', field('', '*class()', '[...new A().class()]')],
    [FIELD, 'a generator named class, in a class that extends a class', 'missed', field('', '*class()', '[...new A().class()]').replace('A {', 'A extends class {} {')],
    [FIELD, 'a method of an object named class', 'missed', `const o = { a: 1, class() { ${LOAD}\n{} } }; o.class()`],
    [FIELD, 'a field named in before one named class', 'followed', `class A { in\nclass = { class: 1 }\nm() { ${LOAD}\n{} } static { new A().m() } }`],
    [FIELD, 'a method behind a field with a value, then a generator named class', 'missed', field('a = 1; b() {}', '*class()', '[...new A().class()]')],
    [FIELD, 'a method named function', 'followed', field('', 'function()', 'new A().function()')],
    [OBJECT, 'plain: a block', 'followed', `{ ${LOAD}\n{} }`],
    [OBJECT, 'a block behind a label', 'followed', `x: { ${LOAD}\n{} }`],
    [OBJECT, 'a block behind a case, and a condition in it', 'followed', `switch (1) { case 1 ? 1 : 2: { ${LOAD}\n{} } }`],
    [OBJECT, 'the body of an arrow', 'followed', `(() => { ${LOAD}\n{} })()`],
    [OBJECT, 'the body of a function that a class extends', 'followed', `class A extends (function () { ${LOAD}\n{} return Object; })() {}`],
    [OBJECT, 'the same with no brackets around it', 'missed', `class A extends function () { ${LOAD}\n{} } {} new A();`],
    [OBJECT, 'a block on the line behind a class with no body of its own name', 'followed', `const o = { class: 1 }; const z = o.class\n{ ${LOAD}\n{} }`],
    [HOLE, 'plain: behind a member', 'missed', `const o = { in: String.raw }; o.in\`\${${PRELOAD}}\``, false],
    [HOLE, 'behind another ${...}', 'missed', `const o = { in: 1 }; f(\`\${o.in}\${${PRELOAD}}\`)`, false],
    [HOLE, 'behind a plain name', 'missed', `f(\`\${o.x}\${${PRELOAD}}\`)`, false],
    [HOLE, 'a second one in it', 'flagged', `f(\`\${o.x}\${[\`\${${PRELOAD}}\`]}\`)`, false],
    [HOLE, 'the options in the last branch of a condition', 'missed', `const p = o ? o : ${PRELOAD}; f(p)`, false],
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      if (asked) assert.deepEqual([...new Set(loadedByNode(source.replaceAll('import(', 'require(')))], ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), asked ? 'followed' : 'flagged');
    });
  }
  // The other way round: what is a function, a method or a body stays one, and loads nothing.
  for (const [what, source] of [
    ['a function named require', 'function require(x) { return x; } require;'],
    ['a member named import', "const o = { import: x => x }; o.import('./t.cjs')"],
    ['a method behind a field named class', 'class A { class; require(x) { return x; } }'],
    ['a method of a class that extends a member named class', 'const o = { class: Object }; class A extends o.class { require(x) { return x; } }'],
    ['a method of a class that extends a class', 'class A extends class {} { require(x) { return x; } }'],
    ['a method of a class that extends an object\'s member', 'class A extends { a: Object }.a { require(x) { return x; } }'],
    ['a method of an object in the last branch of a condition', 'const p = 0 ? 1 : { require(x) { return x; } };'],
  ]) {
    await t.test(`${what} loads nothing`, () => {
      assert.deepEqual(loadedByNode(source.replaceAll('import(', 'imports(').replaceAll('import:', 'imports:')), []);
      if (!/named require/.test(what)) assert.equal(seen(source), 'missed');
    });
  }
});

// The break list of the slash: each place that takes one for a division or for a pattern, or skips something, with what must still
// be found. A quote in a pattern that is read as a division opens a text, and a load behind it on the line is gone; a division that
// is read as a pattern takes the load up to the next slash with it. [place, input, on main, source].
test('break list of the slash: a load behind a division or a pattern is found, whatever stands before the slash', async t => {
  const seen = walkOver(t, 'slash');
  const HEAD = 'behind the condition of a statement a pattern stands (headBefore)';
  const VALUE = 'behind a value in brackets a slash divides (close)';
  const BLOCK = 'behind a block a pattern stands (close)';
  const OBJECT = 'behind a value in braces a slash divides (brace)';
  const LOOP = 'of is a word only between a loop\'s name and its list (joinsLoop)';
  const DONE = 'behind a statement that ends at its line end a pattern stands (behindValue)';
  const ESCAPE = 'an escape in a name is the letter it stands for (escapedName)';
  const HTML = 'an HTML-like comment is flagged (htmlComment)';
  const ASK = 'a ? before .5 asks (?.)';
  const QUOTED = "/'/.test('')";
  const divided = value => `${value} / 2; ${LOAD}; a / 1`;
  for (const [place, input, main, source] of [
    ...[['if', 'if (a) '], ['while', 'let n = 1; while (n--) '], ['for', 'for (const x of [1]) '], ['with', 'with ({}) '], ['an if in an if', 'if (a) if (a) '], ['an if with a call in it', 'if (f(a)) '], ['an if and a line end', 'if (a)\n'], ['else if', 'if (!a) ; else if (a) ']]
      .map(([what, before]) => [HEAD, `behind ${what}`, 'missed', `${before}${QUOTED}; ${LOAD}`]),
    [HEAD, 'for await, in a module or not', 'missed', `(async () => { for await (const x of []) ${QUOTED}; })(); ${LOAD}`],
    [VALUE, 'a value raised', 'missed', `let n = 1; (n)++ / 2; ${LOAD}`],
    [VALUE, 'a value lowered, and a second division', 'missed', `let n = 1; ${divided('(n)--')}`],
    [VALUE, 'a call', 'followed', divided('f(a)')],
    [VALUE, 'a member named if', 'followed', divided('o.if(a)')],
    [VALUE, 'a private method named while', 'followed', `class A { static #while() { return 4; } static { ${divided('this.#while(a)')} } }`],
    [VALUE, 'a pattern raised behind if', 'followed', `if (a) ++/'/.lastIndex; ${LOAD}`],
    ...[['a block', '{} '], ['a block with a line in it', '{ f(a); }\n'], ['if (a) {}', 'if (a) {} '], ['try and finally', 'try {} finally {} '], ['a function', 'function g() {} '], ['an async generator', 'async function* g() {} '],
      ['a class', 'class A {} '], ['a class that extends a class', 'class A extends class {} {} '], ['a labelled block', 'x: {} '], ['a case with a condition in it', 'switch (1) { case a ? 1 : 2: {} '], ['a loop', 'for (const { x } of []) {} '], ['a block in a block', '{ {} } ']]
      .map(([what, before]) => [BLOCK, `behind ${what}`, 'missed', `${before}${QUOTED}; ${LOAD}${before.startsWith('switch') ? ' }' : ''}`]),
    [BLOCK, 'behind the body of an arrow, on the next line', 'missed', `const g = () => {}\n${QUOTED}; ${LOAD}`],
    ...[['an object', 'const z = {}'], ['an object in brackets', '({}'], ['an object in a list', '[{}'], ['an object behind a condition', 'const z = a ? 1 : {}'], ['an object in an object', 'const z = { a: {}'], ['a function as a value', 'const z = function () {}'], ['an async function as a value', 'const z = async function () {}'],
      ['a class as a value', 'const z = class {}'], ['a class as a value that extends one', 'const z = class extends class {} {}'], ['an object behind typeof', 'typeof {}'], ['an object that an arrow gives', '(() => ({}']]
      .map(([what, before]) => { const end = { '({}': ')', '[{}': ']', 'const z = { a: {}': ' }', '(() => ({}': '))' }[before] ?? ''; return [OBJECT, `behind ${what}`, 'followed', `${before} / 2${end}; ${LOAD}; a / 1`]; }),
    [LOOP, 'a variable named of', 'missed', divided('const of = 4; of')],
    [LOOP, 'the same, raised', 'missed', divided('let of = 4; of++')],
    [LOOP, 'in the brackets of a call in a loop', 'missed', `const of = 4; for (const x of [f(of / 2)]) ${LOAD}; a / 1`],
    [LOOP, 'in the first part of a loop', 'missed', `for (let of = 4, i = of / 2; of > 3; of -= 1) ${LOAD}; a / 1`],
    [LOOP, 'a loop whose variable is named of', 'missed', `for (const of of [4]) { of / 2; ${LOAD}; a / 1 }`],
    [LOOP, 'a loop over a pattern', 'followed', `for (const x of /'/[Symbol.split]('a')) ${LOAD}`],
    [LOOP, 'a loop over a pattern whose variable is a list', 'followed', `for (const [x] of /'/[Symbol.split]('a')) ${LOAD}`],
    [LOOP, 'a loop over a pattern whose variable is a member', 'followed', `for (o.of of /'/[Symbol.split]('a')) ${LOAD}`],
    [DONE, 'let z', 'missed', `let z\n${QUOTED}; ${LOAD}`],
    [DONE, 'two names', 'missed', `let y, z\n${QUOTED}; ${LOAD}`],
    [DONE, 'var z', 'missed', `var z\n${QUOTED}; ${LOAD}`],
    [DONE, 'debugger', 'missed', `debugger\n${QUOTED}; ${LOAD}`],
    [DONE, 'break', 'missed', `for (const x of [1]) { if (!x) break\n${QUOTED}; ${LOAD} }`],
    [DONE, 'continue with a label', 'missed', `y: for (const x of [1]) { if (!x) continue y\n${QUOTED}; ${LOAD} }`],
    [DONE, 'a break and a division on the next line', 'followed', `for (const x of [1]) { if (!x) break\n${divided('a')} }`],
    [DONE, 'a name behind a value and a comma', 'followed', `let y, z; ${divided('y, a')}`],
    [ESCAPE, 'plain', 'missed', "r\\u0065quire('./t.cjs')"],
    [ESCAPE, 'in braces', 'missed', "r\\u{65}quire('./t.cjs')"],
    [ESCAPE, 'the first letter, with zeros before it', 'missed', "\\u{0000072}equire('./t.cjs')"],
    [ESCAPE, 'every letter', 'missed', `${[...'require'].map(c => `\\u00${c.charCodeAt(0).toString(16)}`).join('')}('./t.cjs')`],
    [ESCAPE, 'a member that spells a word', 'followed', divided('o.\\u0069n')],
    [HTML, 'a backtick in it', 'missed', `a <!-- \`\n${LOAD}`],
    [HTML, 'a quote in it', 'followed', `a <!-- it's " here\n${LOAD}`],
    [HTML, 'the closing one, first on its line', 'missed', `a\n--> \`\n${LOAD}`],
    [HTML, 'the closing one behind a comment over two lines', 'missed', `a /* x\n*/ --> \`\n${LOAD}`],
    [HTML, 'the closing one at the start', 'missed', `--> \`\n${LOAD}`],
    [HTML, 'one with nothing in it', 'followed', `a <!--\n${LOAD}`],
    [ASK, 'an object behind it', 'followed', `const z = a?.5:{} / 2; ${LOAD}; a / 1`],
    [ASK, 'a block behind a label behind it', 'missed', `a?.5:1; x: {} ${QUOTED}; ${LOAD}`],
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      const given = 'var a = 1, f = x => x, o = { in: 4, if: x => x };';
      assert.deepEqual([...new Set(loadedByNode(`${given}\n${source}`))], ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), 'followed');
    });
  }
  // A module runs what a script takes for an HTML-like comment, so a load there is flagged.
  for (const source of ["a <!--b; import('./t.cjs')", "let n = 2; while (n\n--> 0) import('./t.cjs')"]) assert.equal(seen(source), 'flagged', source);
  // The harmless twins: a text, a template, a pattern or a comment that holds one, and signs that only look like it.
  for (const source of ["const a = '<!-- `'; const b = `\n--> '`; /<!--/.test(a);", '// <!-- it\'s\n/* \n--> */ f();', 'let n = 2; while (n --> 0) f(n); if (n < !--n) f();']) assert.equal(seen(source), 'missed', source);
});

// The break list of names and numbers: a name cut at a letter outside ASCII, or a number that takes the member behind it, leaves
// a word of the language before the slash. [place, input, on main, source].
test('break list of names and numbers: a name in any script is one word, and a member behind a number is a member', async t => {
  const seen = walkOver(t, 'names');
  const START = 'a letter outside ASCII starts a name (letterAt)';
  const PART = 'a name goes on over a letter outside ASCII (nameEnd)';
  const SECOND = 'the second dot of a number asks for a member (NUMBER)';
  const WHOLE = 'a dot behind a number that takes none asks for a member (NUMBER)';
  const POINT = 'a number can start with its dot (NUMBER)';
  const divided = value => `${value} / 2; ${LOAD}; a / 1`;
  for (const [place, input, main, source] of [
    [START, 'plain', 'missed', divided('const édefault = 4; édefault')],
    [START, 'a second division behind it', 'followed', divided('const éreturn = 4; éreturn / 2; éreturn')],
    [START, 'in a template', 'missed', 'const éin = 4; `${éin / 2}`; ' + `${LOAD}; a / 1`],
    [START, 'a letter of two code units', 'missed', divided('const 𠮷of = 4, 𠮷in = 4; 𠮷in')],
    [START, 'a member', 'missed', divided('o.éin')],
    [START, 'a private name', 'missed', `class A { static #éin = 4; static { ${divided('this.#éin')} } }`],
    [START, 'raised', 'missed', divided('let éin = 4; éin++')],
    [START, 'require under such a name', 'flagged', "const é = require; é('./t.cjs')"],
    [PART, 'a word at the end', 'missed', divided('const aéin = 4; aéin')],
    [PART, 'the same behind a second letter', 'missed', divided('const aéüin = 4; aéüin')],
    [PART, 'a mark that joins the letter before it', 'missed', divided('const e\u0301in = 4; e\u0301in')],
    [PART, 'a joiner', 'missed', divided('const a\u200din = 4; a\u200din')],
    [PART, 'an escape in front', 'missed', divided('const \\u0061éin = 4; aéin')],
    [PART, 'a word in front, before a brace', 'followed', `class A { static classé() {} static { ${LOAD}\n{} } }`],
    [PART, 'require under such a name', 'flagged', "const réq = require; réq('./t.cjs')"],
    [SECOND, 'plain', 'missed', divided('1.. default')],
    [SECOND, 'behind a fraction', 'missed', divided('1.5. in')],
    [SECOND, 'a second one behind it', 'followed', divided('1.. in / 1.. in')],
    [SECOND, 'with a comment between', 'missed', divided('1../**/return')],
    [SECOND, 'with no gap', 'followed', divided('1..in')],
    [SECOND, 'with ?.', 'followed', divided('1.?.in')],
    [WHOLE, 'behind an exponent', 'missed', divided('1e5. in')],
    [WHOLE, 'behind an exponent with a sign', 'missed', divided('1.e-5. in')],
    [WHOLE, 'behind a hexadecimal number', 'missed', divided('0x1f. in')],
    [WHOLE, 'behind an old octal number', 'missed', divided('017. in')],
    [WHOLE, 'behind a big integer', 'followed', divided('({})[5n. in]')],
    [WHOLE, 'behind a binary number, with no gap', 'followed', divided('0b11.in')],
    [WHOLE, 'behind digits with a mark between', 'followed', divided('1_0.')],
    [POINT, 'plain', 'missed', divided('.5. in')],
    [POINT, 'behind a question', 'followed', divided('a?.5. in:1')],
    [POINT, 'a second one behind it', 'followed', divided('.5. in / .5. in')],
    [POINT, 'behind the dots of a list', 'missed', divided('[....5.in ?? []]; .5. in')],
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      const given = 'var a = 1, o = { éin: 4 };';
      assert.deepEqual([...new Set(loadedByNode(`${given}\n${source}`))], ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), /^require under/.test(input) ? 'flagged' : 'followed');
    });
  }
  // A member named require is taken for a load behind a number too, as it is behind any value.
  for (const owner of ['o', '1.', '0x1f']) assert.equal(seen(`${owner}.require('./t.cjs')`), 'followed', owner);
  // The harmless twins: a name that only starts or ends with the word of a load loads nothing.
  for (const source of ["érequire('./t.cjs')", "requireé('./t.cjs')", "const éimport = f; éimport('./t.cjs')"]) assert.equal(seen(source), 'missed', source);
});

// The break list of what stands before: a slash, a brace, a class, a function and a field's name are all read by whether a value has
// ended there, an expression goes on or a statement can start (Places). [place, input, on main, source]; Node compiles each, and a
// real parser finds the load in it.
const DIVIDED = value => `${value} / 2; ${LOAD}; a / 1`;
const QUOTED = "/'/.test('')";
// What the parser and Node say of a program, and how many the parser judged alone (random-programs.cjs says when).
const judge = {
  alone: 0,
  of(text, module) { const real = randomPrograms.judged(text, { module }); if (real?.parserAlone) this.alone += 1; return real; },
  told(t) { t.diagnostic(`judged by the parser alone, as this Node does not know using: ${this.alone}`); this.alone = 0; },
};
const loadsAsWritten = source => judge.of(source, /^(?:import|export) /m.test(source))?.loads;
test('a program that declares with using is judged on a Node that does not know the word, and no other one that Node refuses', () => {
  const older = text => !/\busing [a\[]/.test(text) && !text.includes('refused');
  const said = text => randomPrograms.judged(text, { module: false, node: older });
  assert.deepEqual(said(`{ using a = null; ${LOAD} }`), { loads: ['./t.cjs'], patterns: [], parserAlone: true });
  assert.equal(said(`refused; ${LOAD}`), null);
  assert.equal(said(`var using = 4; ${LOAD}`).parserAlone, false);
  assert.equal(randomPrograms.judged(`{ using a = null; refused; ${LOAD} }`, { module: false, node: text => !text.includes('refused') }), null, 'Node knows the word, and refuses the rest');
});
test('break list of what stands before: a load behind a value, an operand or a statement is found', async t => {
  const seen = walkOver(t, 'before');
  const LOOP = 'no statement starts behind a ; in the brackets of a for (before)';
  const FIELD = 'what stands in the value of a class field is no member (namesMember)';
  const ENDS = 'the value of a class field ends at a ; or a line end (namesMember)';
  const NAME = 'a word that is only a name opens nothing (isName)';
  const OPERAND = 'behind this word an expression goes on (BEFORE_OPERAND)';
  const START = 'behind this no expression goes on (before)';
  const VALUE = 'a function or a class that is a value is no declaration (valueAt)';
  const TEXT = 'nothing before a template is looked at from its ${...} (first)';
  const UNSURE = 'what can be read both ways is flagged (doubt)';
  const BODY = `{ ${LOAD}\n{} }`;
  for (const [place, input, main, source] of [
    [LOOP, 'an object in the last part', 'followed', `for (;;{} / 2) { ${LOAD}; break }`],
    [LOOP, 'an object in the middle part', 'followed', `for (; {} / 2 ;) ${LOAD}; a / 1`],
    [LOOP, 'a class', 'followed', `for (; class {} / 2 ;) ; ${LOAD}; a / 1`],
    [LOOP, 'a function', 'followed', `for (; function () {} / 2 ;) ; ${LOAD}; a / 1`],
    [LOOP, 'a for in the head of a for', 'followed', `for (; (() => { for (;; {} / 2) { ${LOAD}; break } })() ;) ;`],
    [FIELD, 'an async function', 'followed', `class A { static a = async function () {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a class that extends a class', 'followed', `class A { static a = class extends class {} { static x = /'/; } / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a class that extends a function', 'followed', `class A { static a = class extends function () { return /'/; ${LOAD} } {} }`],
    [FIELD, 'a class that extends a class, with a field named class', 'missed', `class A { static a = class extends class {} { class\nstatic m() ${BODY} }.m() }`],
    [FIELD, 'a class whose name and extends stand on lines of their own', 'followed', `class A { static a = class\nB\nextends Object {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a function whose name stands on a line of its own', 'followed', `class A { static a = function\nf() {} in {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'in on the next line', 'followed', `class A { static a = 1\nin {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'instanceof on the next line', 'followed', `class A { static a = 1\ninstanceof class {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a word behind a sign on the line before', 'followed', `class A { static a = 1 +\ntypeof {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a class whose name stands on a line of its own and that extends a pattern', 'missed', `class A { static a = class\nB extends /'/.constructor {}; static b = ${LOAD} }`],
    [ENDS, 'the block of an arrow before a field named class with a value', 'followed', `class Row {\n  static done = () => {}\n  static class = 'row'\n  static read(s) { return /'/.test(s) ? null : ${LOAD}; }\n}`],
    [ENDS, 'the same with no value, before a static block', 'followed', `class A { static a = () => {}\nstatic class;\nstatic ${BODY} }`],
    [ENDS, 'the block of an async arrow before a method named class', 'missed', `class A { static a = async () => {}\nstatic class() ${BODY} }`],
    [ENDS, 'the block of an arrow before a method, then a field named class', 'followed', `class A { static a = () => {}\nstatic m() {}\nstatic class = 1\nstatic b() ${BODY} }`],
    ...['in', 'instanceof'].map(word => [ENDS, `the block of an arrow before a field named ${word}, then a method named class`, 'followed', `class A { static a = () => {}\n${word}\nclass() { throw /'/; ${LOAD} } }`]),
    [ENDS, 'the block of an arrow in a condition before a field named class', 'followed', `class A { static a = b ? 1 : () => {}\nstatic class\nstatic c = /'/.x ? 1 : ${LOAD} }`],
    [ENDS, 'a line end before a method named class', 'missed', `class A { a = 1\nclass() ${BODY} }`],
    [ENDS, 'a line end before a static method named class', 'missed', `class A { a = 1\nstatic class() ${BODY} }`],
    ...['#b', "'b'", '5'].map(name => [ENDS, `a line end before ${name}, then a generator named class`, 'missed', `class A { a = 1\n${name}\n*class() ${BODY} }`]),
    ...['#b', "'b'", "'in'", '5'].map(name => [ENDS, `a line end before a method named ${name}, then one named class`, 'missed', `class A { a = 1\n${name}() {} class() { if (1) ${QUOTED}; ${LOAD} } }`]),
    [ENDS, 'a ; before a method named class, with a condition in it', 'missed', `class A { a = 1; class() { if (1) ${QUOTED}; ${LOAD} } }`],
    [ENDS, 'a ; before a field named class', 'missed', `class A { a = 1; class\nm() ${BODY} }`],
    [ENDS, 'the body of a method before one named class', 'missed', `class A { static a() {} class() ${BODY} }`],
    [ENDS, 'an object as the value, before a field named class', 'missed', `class A { a = { b: 1 }\nclass\nm() ${BODY} }`],
    [NAME, 'a class named await, before a block', 'followed', `class await {}\nif (a) ${BODY}`],
    [NAME, 'the same with a pattern in the block', 'followed', `class await {}\n{ throw /'/; ${LOAD} }`],
    [NAME, 'a class that extends await', 'followed', `var await = Object; class A extends await ${BODY.replace("{ ", "{ static { ")} }`],
    [NAME, 'export * as class, before a block', 'followed', `export * as class from 'x'; ${BODY}`],
    [NAME, 'the same with a pattern in the block', 'followed', `export * as class from 'x'; if (a) { throw /'/; ${LOAD} }`],
    [NAME, 'the same with no ;', 'missed', `export * as class from 'x'\ntry ${BODY} catch {}`],
    [NAME, 'the same before a switch', 'followed', `export * as class from 'x'; switch (a) { case /'/: ${LOAD} }`],
    [NAME, 'export default as, before a class', 'missed', `export default as\nclass B { class() ${BODY} }`],
    [NAME, 'a product with as, before a class', 'missed', `a * as\nclass B { class() ${BODY} }`],
    [NAME, 'of as a variable on the next line', 'missed', `a\nof\n${BODY}`],
    [NAME, 'class in a pattern of names, and a pattern in it', 'followed', `const { class: c, b: { d = /'/ } } = a; ${BODY}`],
    [NAME, 'the same with a method in a value', 'missed', `const { class: c, b: { d = { class() ${BODY} } } } = a;`],
    [NAME, 'an object behind a condition in a pattern', 'missed', `const { b: c = a ? 1 : { class() ${BODY} } } = a;`],
    [NAME, 'a word with an escape in it', 'followed', DIVIDED('y\\u0069eld')],
    [NAME, 'a class named of, in brackets', 'followed', `(class of { static ${BODY} })`],
    [NAME, 'a class named of in brackets, before what is waited for', 'followed', `async function f() { (class of {}, await /'/.x, ${LOAD}) }`],
    [NAME, 'the same in a call, the load behind it', 'followed', `async function f() { f(class of {}, await /'/.exec(a)); ${LOAD} }`],
    [NAME, 'the same with a body, before a pattern', 'followed', `x = [class of { m() {} }, /'/, ${LOAD}]`],
    [NAME, 'await using of, in a loop', 'followed', `async function f() { for (await using of of /'/.exec(a)) { ${LOAD} } }`],
    [NAME, 'the same in a for await', 'followed', `async function f() { for await (await using of of /'/.exec(a)) { ${LOAD} } }`],
    ...['in', 'instanceof'].map(word => [NAME, `a variable named using that is waited for, before ${word}`, 'followed', `async function f() { await using ${word} /'/.x; ${LOAD} }`]),
    [NAME, 'the same before a line end', 'followed', `async function f() { await using\ntypeof /'/.x; ${LOAD} }`],
    [NAME, 'of as a variable, in a for await over a part of it', 'missed', `async function f() { for await (using of2 of of / 2) ${LOAD}; a / 1 }`],
    [NAME, 'a class that extends await, before a pattern', 'missed', `var await = Object; class A extends await {} ${QUOTED}; ${LOAD}`],
    [NAME, 'a word behind a text that spells var', 'followed', `'var'\ntypeof /'/.x; ${LOAD}`],
    [NAME, 'a class on the line behind a name that a module exports', 'missed', `export var a\nclass B { class() { if (1) ${QUOTED}; ${LOAD} } }`],
    [NAME, 'a class on the line behind a product', 'missed', `b * a\nclass B { class() { if (1) ${QUOTED}; ${LOAD} } }`],
    [NAME, 'the same, with a pattern behind the block', 'missed', `a\nof\n{} ${QUOTED}; ${LOAD}`],
    [NAME, 'let as a variable', 'followed', DIVIDED('var let = 4; let')],
    ...[['in', 'a in {}'], ['instanceof', 'a instanceof class {}'], ['new', 'new class {}'], ['delete', 'delete {}'], ['void', 'void {}'], ['typeof', 'typeof {}'], ['typeof at a line end', 'typeof\n{}'], ['default', 'export default {}'], ['a function behind void', 'void function () {}']]
      .map(([what, before]) => [OPERAND, what, 'followed', DIVIDED(before)]),
    ...[['throw', 'throw {}'], ['return', 'return {}'], ['yield', 'yield {}'], ['await', 'await {}']].map(([what, before]) => [OPERAND, what, 'followed', `async function* g() { ${DIVIDED(before)} }`]),
    [OPERAND, 'case', 'followed', `switch (a) { case {} / 2: ${LOAD}; a / 1 }`],
    [OPERAND, 'of', 'followed', `for (const x of {} / 2) ${LOAD}; a / 1`],
    [OPERAND, 'of, whose name is of too', 'followed', `for (const of of /'/) { ${LOAD} }`],
    [OPERAND, 'of in a loop with var, whose name is of too', 'followed', `for (var of of /'/) { ${LOAD} }`],
    ...['const', 'let', 'var'].map(word => [OPERAND, `of behind what ${word} takes apart`, 'followed', `for (${word} { a } of /'/) { ${LOAD} }`]),
    [OPERAND, 'of behind an object in an object that is taken apart', 'followed', `for (const { a: { b = {} } } of /'/) { ${LOAD} }`],
    [OPERAND, 'of in a loop with let, whose name is of too', 'followed', `for (let of of /'/) { ${LOAD} }`],
    [OPERAND, 'extends', 'missed', `class A extends /'/.constructor { static m = ${LOAD} }`],
    [OPERAND, 'of in a for await', 'followed', `async function f() { for await (const x of /'/) { ${LOAD} } }`],
    [OPERAND, 'of behind a variable named let', 'followed', `for (var let of {} / 2) ${LOAD}; a / 1`],
    [START, 'a {', 'followed', `{ ${BODY} }`],
    [START, 'a list', 'followed', `a = [1]\n${BODY}`],
    [START, 'a value raised', 'followed', `a++\n${BODY}`],
    [START, 'a value lowered', 'followed', `a--\n${BODY}`],
    [START, 'a pattern raised on the next line', 'followed', `a\n++/'/.lastIndex; ${LOAD}`],
    [START, 'else', 'followed', `if (a) ; else ${QUOTED}; ${LOAD}`],
    [START, 'do', 'followed', `do ${QUOTED}; while (0); ${LOAD}`],
    [START, 'a break with a label', 'missed', `y: for (;;) { if (a) break y\n${QUOTED}; ${LOAD} }`],
    [START, 'a call, and a block on the next line', 'missed', `x = -f(a)\n{} ${QUOTED}; ${LOAD}`],
    [START, 'the body of a method named by a text, behind a field with a value', 'missed', `class A { a = 1\n'm'() {} class() ${BODY} }`],
    [VALUE, 'a text that spells typeof', 'followed', DIVIDED("'typeof'")],
    [VALUE, 'a text that spells if, called', 'followed', DIVIDED("'if'(a)")],
    [VALUE, 'what is waited for in brackets', 'followed', `async function f() { ${DIVIDED('await (a)')} }`],
    [START, 'continue', 'missed', `for (const x of [1]) { continue\n${QUOTED}; ${LOAD} }`],
    [START, 'return at a line end', 'followed', `function f() { return\n${BODY} }`],
    [START, 'a block on the line behind return, before a pattern', 'missed', `(() => { return\n{} ${QUOTED}; })(); ${LOAD}`],
    [START, 'the same behind yield', 'missed', `function* g() { yield\n{} ${QUOTED}; ${LOAD} }`],
    [START, 'a label in a block', 'followed', `{ x: ${BODY} }`],
    [START, 'an object behind the : of a condition behind a label', 'followed', `a: ${DIVIDED('b ? c : {}')}`],
    [START, 'a ? that has its : before a label', 'missed', `a ? 1 : 2; x: {} ${QUOTED}; ${LOAD}`],
    [VALUE, 'a function with a name', 'followed', DIVIDED('x = function f() {}')],
    [VALUE, 'a generator', 'followed', DIVIDED('x = function* () {}')],
    [VALUE, 'an async generator with a name', 'followed', DIVIDED('x = async function* g() {}')],
    [VALUE, 'export default class', 'missed', `export default class {}\n${QUOTED}; ${LOAD}`],
    [VALUE, 'export default function', 'missed', `export default function () {}\n${QUOTED}; ${LOAD}`],
    [VALUE, 'a word behind ... in an object', 'followed', `x = { ...typeof /'/.x }; ${LOAD}`],
    [VALUE, 'a class behind ... in an object', 'missed', `x = { ...class { class() ${BODY} } }`],
    [VALUE, 'a class behind = in an object that is taken apart', 'missed', `({ b = class { class() ${BODY} } } = a)`],
    [TEXT, 'an object in a template that an arrow gives', 'followed', '() => `${{} / 2}`; ' + `${LOAD}; a / 1`],
    [TEXT, 'an object behind a load in a template of a class field', 'missed', `class A { static a = \`\${1, ${LOAD}}\${{}}\` }`],
    [TEXT, 'a class in a template that a module exports', 'followed', 'export default `${class {} / 2}`; ' + `${LOAD}; a / 1`],
    [TEXT, 'a division in a template behind break', 'followed', 'for (;;) { break\n`${a / 2}`; ' + `${LOAD}; a / 1 }`],
    [TEXT, 'a function with a template in its brackets', 'followed', DIVIDED('x = function (a = `${1}`) {}')],
    [TEXT, 'a text that spells {', 'followed', "`${'{'}`; " + LOAD],
    [TEXT, 'a text that spells }, and a quote behind it', 'followed', "`${'}' + `'`}`; " + LOAD],
    [TEXT, 'a bracket left open in it', 'missed', 'for (const x of `${/[`]/u}`) ' + `${QUOTED}; ${LOAD}`],
    [UNSURE, 'a variable named yield', 'missed', DIVIDED('var yield = 4; yield')],
    [UNSURE, 'a variable named await', 'missed', DIVIDED('var await = 4; await')],
    [VALUE, 'a pattern behind a function on the line behind a variable named async', 'missed', `x = async\nfunction f() {} /\`/.x\n${LOAD}`],
    ...['yield++', 'yield--', 'await++', 'await--', 'yield ++ /* a */'].map(raised => [UNSURE, `a division behind ${raised}`, 'missed', DIVIDED(`var yield = 4, await = 4; ${raised}`)]),
    [UNSURE, 'a block on the line behind await--', 'missed', `var await = 4; await--\n{} ${QUOTED}; ${LOAD}`],
    [UNSURE, 'a class on the line behind yield++', 'missed', `var yield = 4; yield++\nclass A {} ${QUOTED}; ${LOAD}`],
    [UNSURE, 'a pattern raised behind yield', 'followed', `function* g() { yield ++/'/.x; ${LOAD} }`],
    [UNSURE, 'a pattern behind yield', 'followed', `function* g() { yield /'/; ${LOAD} }`],
    [UNSURE, 'a block behind a variable named let', 'missed', `throw let\n{ if (a) ${QUOTED}; ${LOAD} }`],
    [UNSURE, 'a block behind a variable named await', 'missed', `var o, await\n${BODY}`],
    [UNSURE, 'the last of two names, the first with a value', 'missed', `let b = 1, z\n${QUOTED}; ${LOAD}`],
    [UNSURE, 'the same with var', 'missed', `var b = 1, z\n${QUOTED}; ${LOAD}`],
    [UNSURE, 'a variable named let, and a division on the line behind', 'followed', `if (a) let\nb\n/ 2; ${LOAD}; a / 1`],
    [OPERAND, 'of behind a variable named using', 'followed', `for (using of /'/) { ${LOAD} }`],
    [OPERAND, 'of behind a variable named await', 'followed', `for (var await of /'/) { ${LOAD} }`],
    [OPERAND, 'of behind a variable named yield', 'followed', `for (var yield of /'/) { ${LOAD} }`],
    ...["import 'x'", "import b from 'x'", "import { b } from 'x'", "export { b } from 'x'", "export * as b from 'x'", "export * from 'x'"].map(before => [UNSURE, `${before} with no ;`, 'missed', `${before}\n${QUOTED}; ${LOAD}`]),
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      assert.deepEqual(loadsAsWritten(source), ['./t.cjs'], 'Node takes it, and the load is one');
      if (place === UNSURE) assert.equal(tokenize(source).at(-1).type, 'unsure', 'the reader itself says so');
      else assert.equal(seen(source), 'followed');
    });
  }
  // The harmless twins: what cannot be read both ways, and a function named require.
  for (const source of ['class A { a = async function require(x) { return x; } }', 'class A { a = class extends class {} { require(x) { return x; } } }', "import x from 'x'; /'/.test('')", 'let b = 1, z; b\n/ 2 / 1', 'let b = 1\na, b / 2 / 1', 'f(); a, b\n/ 2 / 1', "a = 'x' / 2 / 1", "typeof 'x' / 2 / 1", 'x = typeof\n{ b: 1 }', 'let {\nb } = a', 'async function f() { await { b: 1 }; }', 'let b = 1\na, 2\n/ 3 / 1', 'let b = 1\na\n/ 2 / 1', `let z\n${QUOTED}`, 'for (const x of a) f(x)', 'function* g() { yield 1; }', 'async function f() { await a; }',
    "1\n'x'\n/ 2 / 1", 'var aw\\u0061it = 4; aw\\u0061it / 2 / 1', 'let a = 1; b, c\n/ 2 / 1', 'let a = 1\n--a', 'a++\n{}', 'function* g() { yield ++{}.x }']) {
    assert.deepEqual(loadsAsWritten(source), [], source);
    assert.equal(seen(source), 'missed', source);
  }
});

// Every word that the reader knows, and every word that is one only in places, as a name in each place where it can stand.
test('each word of the language is only a name as a member, a field, a label, an exported name or a class', t => {
  const seen = walkOver(t, 'each-word');
  const words = ['typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'await', 'extends', 'return', 'yield', 'do', 'else', 'break', 'continue', 'debugger', 'class', 'function', 'if', 'while', 'for', 'with', 'let', 'var', 'const', 'get', 'set', 'static', 'async', 'as', 'from', 'import', 'export'];
  // Read as the body of a class or as an object, its `x:` is no label, and the pattern behind the block a division.
  const BODY = `{ x: {} /'/.x; ${LOAD}\n{} }`;
  const places = [
    w => `for (; a.${w} / 2 ;) ${LOAD}; a / 1`, w => `for (;; { ${w}: 1 }.${w} / 2) { ${LOAD}; break }`, w => `for (; { ${w}() {} } / 2 ;) { ${LOAD}; a / 1 }`,
    w => `class A { ${w}\nm() ${BODY} }`, w => `class A { ${w} = 1\n${w}2 = 1; m() ${BODY} }`, w => `class A { a = 1\n${w}() ${BODY} }`, w => `class A { static ${w} = /'/; b = ${LOAD} }`, w => `class A { a = this.${w}\n${w}\nm() ${BODY} }`, w => `class A { a = class { ${w}\nm() ${BODY} } }`,
    w => `class A { #${w}\nm() ${BODY} }`, w => `class A { a = async function ${w}() {} / 2; b = ${LOAD}; c = 1 / 1 }`, w => `class A { a = class ${w} extends class {} { m() ${BODY} } }`,
    w => `export * as ${w} from 'x'; ${BODY}`, w => `export { a as ${w} } from 'x'; if (a) { throw /'/; ${LOAD} }`, w => `import { ${w} as b } from 'x'; ${BODY}`, w => `import b from 'x' with { ${w}: 'json' }; ${BODY}`, w => `const { ${w}: c, b: { d = /'/ } } = a; ${BODY}`,
    w => `class ${w} {}\n{ throw /'/; ${LOAD} }`, w => `class ${w} {}\nif (a) ${BODY}`, w => `class A extends ${w} { m() ${BODY} }`, w => `${w}: ${BODY}`, w => `var ${w} = 4; ${DIVIDED(w)}`, w => `x = { ${w}: 1, a() ${BODY} }`, w => `x = { a: 1, ${w}() ${BODY} }`,
  ];
  let tried = 0;
  const lost = [];
  for (const source of places.flatMap(place => words.map(place))) {
    if (loadsAsWritten(source)?.length !== 1) continue;
    tried += 1;
    if (seen(source) !== 'followed') lost.push(source);
  }
  judge.told(t);
  t.diagnostic(`each word in each place: ${tried} tried, ${lost.length} only flagged`);
  // These two can be read both ways, and are flagged.
  assert.deepEqual(lost, ['await', 'yield'].map(w => `var ${w} = 4; ${DIVIDED(w)}`));
  assert.ok(tried > 600, `only ${tried} are JavaScript`);
});

// What the random makers are asked for: [maker, seed, whether as a module, how many programs].
const { blindMaker, maker } = randomPrograms;
const RANDOM = [[maker, 1, false, 1500], [maker, 2, true, 1200], [blindMaker, 3, false, 6000]];
// Each program of `made` that is JavaScript and holds a load: its text, and what a real parser says of it.
function* programsOf([make, seed, module, made]) {
  const from = make(seed);
  for (let n = 0; n < made; n += 1) {
    const text = from.program({ module });
    const real = text.length < 1500 ? judge.of(text, module) : null;
    if (real?.loads.length > 0) yield { text, real };
  }
}
const anyTarget = t => {
  const root = tempRoot(t, 'random');
  for (let n = 0; n < 200; n += 1) write(root, `repo/scripts/t${n}.cjs`, '');
  return new TreeReader(root);
};
// The loads of `real` that the walk neither finds nor flags anything beside.
const lostIn = (reader, text, real, tokens) => {
  const { loads, unresolved } = edgesOf(reader, 'repo/scripts/a.cjs', text, tokens);
  return unresolved.length > 0 ? [] : real.loads.filter(name => !loads.includes(path.posix.join('repo/scripts', name)));
};
const shortest = list => list.sort((a, b) => a.text.length - b.text.length).slice(0, 5);

// Random programs from fixed seeds: each load is found, and each pattern is read as one, unless the reader says it cannot be sure. What
// only the net under the reader flags counts as lost here.
test('no load in a random program is lost without a word, and a slash is read as a real parser reads it', t => {
  const reader = anyTarget(t);
  for (const asked of RANDOM) {
    const wrong = [];
    const count = { programs: 0, loads: 0, flagged: 0 };
    for (const { text, real } of programsOf(asked)) {
      count.programs += 1;
      count.loads += real.loads.length;
      const tokens = tokenize(text);
      const { loads } = edgesOf(reader, 'repo/scripts/a.cjs', text, tokens);
      const lost = real.loads.filter(name => !loads.includes(path.posix.join('repo/scripts', name)));
      const patterns = tokens.filter(token => token.type === 'regex').map(token => token.at);
      const unsure = tokens.at(-1).type === 'unsure';
      if (unsure) count.flagged += 1;
      if (!unsure && (lost.length > 0 || String(patterns) !== String(real.patterns))) wrong.push({ text, lost, patterns, real: real.patterns });
    }
    t.diagnostic(`random programs (${asked[0].name} ${asked[1]}): ${count.programs}, with ${count.loads} loads; ${count.flagged} flagged; ${wrong.length} wrong`);
    assert.deepEqual(shortest(wrong), []);
    assert.ok(count.programs > 150 && count.flagged * 8 < count.programs, JSON.stringify(count));
  }
  judge.told(t);
});

// The net under the reader (Shadow in repo/scripts/toolkit-js-tokens.cjs, hiddenLoad in toolkit-hook-graph-forms.cjs) must hold whatever misleads the
// reader, the next mistake too, so here the reader is made to err: a slash it had to judge is read the other way, one at a time and
// then all, and every block as the body of a class. The reader itself is compiled from its file with those two answers changed.
const misreading = () => {
  let source = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-js-tokens.cjs'), 'utf8');
  for (const [answer, wrong] of [
    ['const how = places.slash(line);', 'const how = places.judges() ? misread.slash(places.slash(line)) : places.slash(line);'],
    ["this.#tokens[k].role = declared ? 'pattern' : kind;", "this.#tokens[k].role = declared ? 'pattern' : misread.brace(kind);"],
  ]) {
    assert.equal(source.split(answer).length, 2, `the reader still holds: ${answer}`);
    source = source.replace(answer, () => wrong);
  }
  let seen = 0;
  let turned = null;
  const misread = {
    slash: how => { seen += 1; return turned !== 'all' && turned !== seen ? how : how === 'divides' ? 'opens' : 'divides'; },
    brace: kind => (turned === 'all' && kind === 'block' ? 'class' : kind),
  };
  const module = { exports: {} };
  new Function('module', 'misread', source)(module, misread);
  const read = (text, turn) => { [seen, turned] = [0, turn]; return module.exports.tokenize(text); };
  // Each way to misread `text`, as its tokens.
  return function* (text) {
    read(text, null);
    const slashes = Math.min(seen, 6);
    for (let turn = 1; turn <= slashes; turn += 1) yield read(text, turn);
    if (slashes > 0) yield read(text, 'all');
  };
};
// The break list of the net: what it takes for a load, where it looks, and what it must leave quiet, as ordinary code holds it.
test('break list of the net: what looks like a load is flagged within reach of a slash, and prose is not', t => {
  const reader = anyTarget(t);
  const flagged = source => edgesOf(reader, 'repo/scripts/a.cjs', source).unresolved.filter(why => why.startsWith('a slash that can divide or open a pattern (line '));
  const CHILD = "const cp = require('node:child_process'); const { fork: start } = cp;\n";
  const words = [
    ...['require', '_load', 'fork', 'Worker', 'execPath', 'argv0', 'execArgv', 'NODE_OPTIONS', 'node_options', 'start', 'cp'].flatMap(word => [word, `${word}.call(`, `a in ${word}(`, `b\n${word}(`, `[${word}, b]`, `const b = ${word}\nb(`, `{ '${word}': b }`, `a['${word}'](`]),
    ...['import', 'createRequire', 'spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync'].flatMap(word => [`${word}(`, `${word} (`, `${word}\n(`, `${word}?.(`, `${word}/* a */(`, `${word} // a\n// b\n(`, `await ${word}(`, `b\n${word}(`, `${word} . apply(`]),
    'execPath.trim()', 'execPath . trim()', 'execPath in b', 'fork as b', 'Worker instanceof b', "'node'", '/bin/node`', '/node.exe\'',
    "import 'x'", "from 'x'", "import b from './x'", "b as c } from './x'", "from // a\n// b\n './x'", "from/* a */'#x'", "import/**/'@a/b'", 'from "%2e/x"', "from '%2e/x'", 'from // import\n// c\n(d)', 'from /* import /*/ a */ (d)',
  ];
  const quiet = ['import what is needed', 'taken from there', 'execute', '-exec {} +', 'spawn a child', 'requirement', 'prerequire', '$require', 'a node here', 'started', 'export this', 'import', 'import{a}from', 'import.meta',
    // Prose, as the comments and texts of ordinary code hold it.
    '(`from` null, or a folder', 'a folder brought from', 'From")', 'ran from \'\' to', "from 'one place to another'", 'a fork in the road', 'it can require, then', 'needs require.', 'what the fork, once', 'a Worker thread', 'execPath. The', 'require.resolve(a)', 'the exec (a call)', 'spawn, then', 'exec: a', 'createRequire, once', 'import them'];
  // In a template, whose lines are lines, or in a text where the word holds a backtick.
  for (const word of words) assert.equal(flagged(`${CHILD}x = a / 2 + ` + (word.includes('`') ? JSON.stringify(`/ ${word}`) : `\`/ ${word}\``)).length, 1, `flagged: ${word}`);
  for (const word of quiet) assert.deepEqual(flagged(`${CHILD}x = a / 2 // / ${word}\nb = 1`), [], `quiet: ${word}`);
  const OPEN = 'x = a / `/\n${b}`';
  for (const [where, source, flags] of [
    ['a comment on its line', 'a / 2 // require', 1], ['a block comment on its line', 'a / 2 /* / require */', 1], ['a pattern on its line', 'a / 2 + /require/.x', 1], ['a template on its line', 'a / 2 + `/ require`', 1], ['behind a )', '(a) / 2 + "/ require"', 1], ['behind a }', '({}) ? {} / 2 + "/ require" : 1', 1],
    ['behind a ++', 'a++ / 2 + "/ require"', 1], ['behind a text', "'a' / 2 + \"/ require\"", 1], ['in a ${...}', '`${a / 2}/ require`', 1],
    ['a later line, behind a line that can end in a template: a template', `${OPEN}\ny = \` require\``, 1], ['the same: right behind a quote, where no code goes on', `${OPEN}\ny = \`require\``, 0], ['the same: a text with a backtick', `${OPEN}\ny = "\` require"`, 1], ['the same: a text with ${', `${OPEN}\ny = "\${ require"`, 1],
    ['a later line, behind one that can end in a comment: the end of one', 'x = a / 2 + "/ /* "\n// b */ require', 1],
    ['a later line, where the line of the slash stands behind a template and not in it', '`${b}`\nx = a / 2 + "/"\ny = "` require"', 0],
    ['the next line, behind a text over a Unicode line end', "x = a / 2 + '/\u2028'\n+ `require`", 0],
    ['the next line, where every reading of the line ends the same', 'x = a / 2 + "/"\ny = "require"', 0], ['a later line: a text with no backtick', `${OPEN}\ny = "require"`, 0], ['a text before the slash', 'x = "require" + a / 2 + "/"', 0],
    ['behind a ]', 'x = [1] / 2 + "/ require"', 0], ['behind a template', 'x = `)` / 2 + "/ require"', 0], ['what runs in a ${...}, which is read as such', 'x = a / 2 + `/ ${require}`', 0], ['a name in quotes behind from', 'x = a / 2 + `/ from "${b}"`', 0], ['behind a number', 'x = 4 / 2 + "/ require"', 0], ['a slash that no other one follows', 'x = a / 2 + "require"', 0], ['a pattern behind a sign', 'x = /require/', 0],
  ]) assert.equal(flagged(source).length, flags, where);
  // A reason names the line and the word, so its reader finds the place.
  const why = word => [`a slash that can divide or open a pattern (line 2) can hide a load (line 3: ${word}): reword that place, or give the slash a line with no text, comment or backtick behind it`];
  const prose = 'a\nx = b / 2 + `/${a}`;\n// `(fork, once)\n';
  assert.deepEqual(flagged(`${CHILD.trim()} ${prose}`), why('fork'));
  // Both ways out that it names.
  assert.deepEqual(flagged(CHILD + prose.replace('(fork, once)', 'a fork, once')), []);
  assert.deepEqual(flagged(CHILD + prose.replace(' + ', '\n + ')), []);
});
test('a load behind a slash that is misread is still found or flagged, whatever misled the reader', t => {
  const reader = anyTarget(t);
  const misread = misreading();
  const Q = "/'/";
  const L = "require('./t0.cjs')";
  // The forms that reviews found while the reader took each for something else, with what it took wrongly put right since.
  const FORMS = [
    `for (;; { a } / 2) { ${L}; a / 1; break }`, `for (; function () {} / 2; ) { ${L}; a / 1; break }`, `for (;; class {} / 2) { ${L}; a / 1; break }`,
    `class A { static a = async function () {} / 2; static b = ${L}; static c = 1 / 1 }`, `class A { static a = class extends ${Q}.constructor {}; static b = ${L} }`,
    `const { class: c, b: { d = ${Q} } } = a; ${L}`, `class await { static a = ${Q}; static b = ${L} }`,
    `class Row {\n  static done = () => {}\n  static class = 'row'\n  static read(s) { return ${Q}.test(s) ? null : ${L}; }\n}`,
    `async function f() { (class of {}, await ${Q}.x, ${L}); }`, `async function f() { for (await using of of ${Q}.exec(a)) { ${L} } }`,
    `var yield = 4; yield++ / 2; ${L}; 1 / 1`, `var await = 4; await-- / 2; ${L}; 1 / 1`,
    `x = a / \`'\${b}\`; ${L}`, `x = a / \`/\n${'$'}{b}\`; ${L}`, `a / 2 /* ' */; ${L}; '/'`,
    // One for each part of the net: what a misread line can leave open, and where the next lines pick it up.
    `{} /'/.x + // ' ]\n/'/.test(''); ${L}`, `\`${'$'}{a / 2} /\n'${'$'}{${L}}'\``, `a / '/\\\n'; ${L}`, `a / '/\\\r\n'; ${L}`, `a / '/\\\n \\\n'; ${L}`, `a / \`/\n'\`; ${L}`, `a / \`/\n'${'$'}{${L}}'\``,
    `a / 2 /* /\n' */; ${L}`, `a / \`/\`; ${L}; '${'$'}{b}'`, `a / 2 + '/\u2028'; ${L}`, `debugger\n/'/ /*\n*// a; ${L}`, `const { a: { b /**/ = ([a / a]) } }/*\n*/ = function () { /'/; ${L} }`,
    `({} / a)\`/\n/'/\n\`; ${L}`, `{ (\`${'$'}{{} / a}\`//\n) }${L}`, `x = a / 2 + "/"\nb = \`${'$'}{${L}}\``,
  ];
  const count = { programs: 0, readings: 0, hidden: 0 };
  const lost = [];
  const ask = (text, real) => {
    count.programs += 1;
    for (const tokens of misread(text)) {
      count.readings += 1;
      const missed = lostIn(reader, text, real, tokens);
      if (missed.length > 0) lost.push({ text, missed });
      tokens.shadowed = [];
      if (lostIn(reader, text, real, tokens).length > 0) count.hidden += 1;
    }
  };
  for (const text of FORMS) { const real = judge.of(text, false); assert.deepEqual(real?.loads, ['./t0.cjs'], text); ask(text, real); }
  assert.ok(count.hidden >= FORMS.length / 2, `only ${count.hidden} of the forms need the net`);
  for (const [make, seed, module, made] of RANDOM) for (const { text, real } of programsOf([make, seed + 10, module, made / 5])) ask(text, real);
  judge.told(t);
  t.diagnostic(`misread on purpose: ${count.programs} programs, ${count.readings} readings; ${count.hidden} hide a load from a reader with no net; ${lost.length} lost`);
  assert.deepEqual(shortest(lost), []);
});

test('a long line of slashes that open no pattern is read in linear time', () => {
  for (const [name, unit] of [['open lists', '=/[ '], ['slashes behind backslashes', '\\/'], ['divisions', '= / 2\n'], ['raised values', 'n++/2;'], ['blocks behind return', "return{require('x'){}};"],
    ['names behind let', 'let a,b,c/2,d/2;'], ['one long let', 'a,'], ['escapes', '\\u0061'], ['HTML-like comments', '<!--\n'], ['closing ones', '\n-->'], ['brackets that close none', '(}'], ['classes with no body', 'class '], ['conditions', 'if(a)/2/;{}/2/;'], ['variables named of', 'of/2;'], ['questions', '?.5:'],
    ['letters outside ASCII', 'é'], ['the same with escapes between', 'é\\u0061'], ['letters of two code units', '𠮷'], ['zeros', '0'], ['digits', '1'], ['numbers', '1..in/2;'], ['numbers with a mark between', '1_'], ['dots', '.5']]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `=/${unit.repeat(20000)}`, { maxPasses: 400 });
    assert.ok(read.ok, `${name}: ${read.message}`);
  }
  // The net asks what stands behind each word within reach of a slash, over comments too: each stretch and each comment is read once.
  for (const [name, unit, last] of [['words in one line comment', ' from //', ''], ['words in lines of comments', '` from\n// ', ''], ['words in block comments', 'from /*', ''], ['texts before a word', '\na / 2 + "/ ";', `${' '.repeat(400000)}// from`]]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `x = a / 2 + \`/\`;\n// \`${unit.repeat(20000)}\n${last}`, { maxPasses: 100 });
    assert.ok(read.ok, `${name}: ${read.message}`);
  }
  // A long line of names before a brace that holds many calls: what the brace opens is asked of each call.
  for (const [name, unit] of [['private names', '#a '], ['a chain of private names', '.#a'], ['a chain of plain names', '.aa'], ['words that open a class', 'class ']]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `class A extends a${unit.repeat(200000 / unit.length)}{${'require(x){}'.repeat(8000)}}`, { maxPasses: 400 });
    assert.ok(read.ok, `${name} before a brace: ${read.message}`);
  }
  // Lines that start with `-->` behind one long line: whether each is first on its line is asked of the last token.
  for (const [name, long] of [['a comment', `/*${'x'.repeat(100000)}*/`], ['a text', `'${'x'.repeat(100000)}'`], ['blanks', `a${' '.repeat(100000)}`]]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `a${long}${'\n-->'.repeat(8000)}`, { maxPasses: 400 });
    assert.ok(read.ok, `lines behind ${name}: ${read.message}`);
  }
  // Templates in templates, as deep as the walk follows them, with a value raised behind each.
  const depth = 1500;
  const wide = ' '.repeat(130);
  const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `${`\`\${${wide}`.repeat(depth)}n${`}\`++/2${wide}`.repeat(depth)}`, { maxPasses: 10 });
  assert.ok(read.ok, `templates in templates: ${read.message}`);
});
