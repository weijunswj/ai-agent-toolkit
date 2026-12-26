'use strict';

// Part of the table of when task auto-merge asks the owner (support/owner-ask-matrix.cjs says what it is).
// What the change touches.

const test = require('node:test');

const { clean } = require('./support/train-owner-scene.cjs');
const { rows } = require('./support/owner-ask-matrix.cjs');

test.after(clean);

rows(['reviewed, nothing listed, NORMAL', 'reviewed, nothing listed, RISKY', 'touches an entry by its path', 'touches an entry by its words']);
