'use strict';

// One writer for a parent's attention list (#1296 S1). A write that sets the list itself bypasses the
// kept answers (private.attention_kept), so answers the bound trims are lost and their findings come back
// as new. Every write goes through writeParentAttention; only the retired-code migration (it drops codes
// no Toolkit raises any more) also sets the list. A pass report's or a read-out's `attention` field is no
// document and may be set.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const DIR = path.resolve(__dirname, '../../skills/github-program-reconciler/scripts');
const ALLOWED_FUNCTIONS = ['writeParentAttention', 'dropRetiredFindings'];
const NOT_DOCUMENTS = new Set(['report', 'facts']);
// An assignment to `<name>.attention` (or `<name>['attention']`), and an object literal built from a list fold.
const ASSIGNS = /([\w$\])]+)\s*(?:\.attention|\[['"]attention['"]\])\s*(?:=(?!=)|\|\|=|\?\?=)/g;
const LITERAL = /attention\s*:\s*(?:state\.)?(?:foldAttention|foldList|boundAttention)\(/;

// The writes in a text that are not on a pass report or read-out: [{ line, text }].
function writesIn(text) {
  return text.split('\n').flatMap((line, index) => {
    const assigns = [...line.matchAll(ASSIGNS)].filter(match => !NOT_DOCUMENTS.has(match[1]));
    return assigns.length || LITERAL.test(line) ? [{ line: index + 1, text: line.trim() }] : [];
  });
}

// The text without a top-level function, from its declaration to its closing brace at column 0.
function without(text, name) {
  const start = text.search(new RegExp(`^function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `${name} is still a top-level function`);
  const end = text.indexOf('\n}\n', start);
  return `${text.slice(0, start)}${'\n'.repeat(text.slice(start, end + 3).split('\n').length - 1)}${text.slice(end + 3)}`;
}

test('only writeParentAttention (and the retired-code migration) sets a parent\'s attention list', () => {
  const offenders = [];
  for (const name of fs.readdirSync(DIR).filter(file => file.endsWith('.cjs'))) {
    // A Windows checkout reads CRLF; the cut finds a function's end by its line breaks.
    let text = fs.readFileSync(path.join(DIR, name), 'utf8').replace(/\r\n/g, '\n');
    if (name === 'programme-state.cjs') for (const allowed of ALLOWED_FUNCTIONS) text = without(text, allowed);
    offenders.push(...writesIn(text).map(write => `${name}:${write.line}: ${write.text}`));
  }
  assert.deepEqual(offenders, [], 'route these writes through writeParentAttention');
});

test('the check finds a write that sets the list itself, and nothing else', () => {
  for (const line of ['doc.attention = next;', "next['attention'] = list;", 'parent.attention ||= [];', 'const x = { attention: foldAttention(list, fold) };']) {
    assert.equal(writesIn(`function other() {\n  ${line}\n}\n`).length, 1, line);
  }
  for (const line of ['if (doc.attention === next) return;', 'report.attention = line;', 'const list = doc.attention || [];']) assert.deepEqual(writesIn(line), [], line);
});
