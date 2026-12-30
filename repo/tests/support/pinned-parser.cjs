'use strict';

// A script read by the JavaScript parser of Toolkit's checks (codeParser), for the tests: { tree, tokens, comments }. Where that
// fails, the error names the script and the next step, so a red test never says only what the parser said. The failure this
// prevents: without node_modules twenty tests failed with "Cannot read properties of undefined (reading 'parse')".
//
// Versions of the parser read some forms differently, and a checkout without node_modules of its own finds whatever copy lies in a
// folder above it, so only the pinned one may answer. This stands here and not in codeParser, as hooks reach that script: a
// package.json it read would make each change of package.json wait for the owner.

const path = require('node:path');
const PINNED = require('../../../package.json').devDependencies.acorn;
const { PARSE_OPTIONS, codeParser } = require('../../scripts/toolkit-readers-first.cjs');

const FIX = 'correct that line, or write it plainer: a semicolon at its end, and a name of its own for what stands before a slash';

// The line of a place in a text, counted by each line end that Node knows.
const lineAt = (text, at) => text.slice(0, at).split(/\r\n?|[\n\u2028\u2029]/).length;

// A script the parser cannot read, with the parts of the message for who words it anew.
class UnreadScript extends SyntaxError {
  constructor(file, text, { message, pos = 0 }) {
    const problem = `the parser cannot read this script (${message})`;
    super(`${file}:${lineAt(text, pos)}: ${problem}; ${FIX}`);
    Object.assign(this, { at: pos, problem, fix: FIX });
  }
}

// Node reads a .cjs file as CommonJS, a .mjs file as a module and a .js file as CommonJS first, as a module where that fails. Where
// both fail, the module's error is told if the other one only says that the script is a module, else the one further down.
function parseScript(file, text) {
  const { Parser, problem } = codeParser();
  if (problem) throw new Error(`${file} was not read: ${problem} in this checkout`);
  const { version } = require('acorn');
  if (version !== PINNED) throw new Error(`${file} was not read: the JavaScript parser found here is acorn ${version}, not the pinned ${PINNED}, so its answer does not count; run npm ci in this checkout`);
  let error;
  for (const sourceType of { '.cjs': ['commonjs'], '.mjs': ['module'] }[path.extname(file)] ?? ['commonjs', 'module']) {
    const [tokens, comments] = [[], []];
    try { return { tree: Parser.parse(text, { ...PARSE_OPTIONS, sourceType, onToken: tokens, onComment: comments }), tokens, comments }; }
    catch (caught) { if (!error || /sourceType: module|outside a module/.test(error.message) || caught.pos > error.pos) error = caught; }
  }
  throw new UnreadScript(file, text, error);
}

module.exports = { UnreadScript, lineAt, parseScript };
