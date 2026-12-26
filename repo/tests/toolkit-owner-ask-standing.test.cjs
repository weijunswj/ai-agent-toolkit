'use strict';

// Part of the table of when task auto-merge asks the owner (support/owner-ask-matrix.cjs says what it is).
// What the owner's standing answer needs first.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { clean } = require('./support/train-owner-scene.cjs');
const { ROWS, rows } = require('./support/owner-ask-matrix.cjs');

test.after(clean);

rows(['opened by another account', 'no UAT: line', 'task auto-merge off']);

test('every row of the table is run by one of its test files', () => {
  const text = fs.readdirSync(__dirname).filter(name => /^toolkit-owner-ask-.*\.test\.cjs$/.test(name)).map(name => fs.readFileSync(path.join(__dirname, name), 'utf8')).join('\n').replaceAll("\\'", "'");
  assert.deepEqual(Object.keys(ROWS).filter(name => !new RegExp(`^rows\\(.*'${name}'`, 'm').test(text)), []);
});
