'use strict';

// Each way a shell takes a script, with each place a text may come from, beside each single harmless text in front of it and behind it: all such cells,
// where the closed test (toolkit-shell-closed.test.cjs) asks a share of the larger set. Named failure: that share held no plain line of half the shells,
// so a wrong fact about one of them freed calls and no test saw it. The lines are made by program and are only read, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { KINDS, cells } = require('./toolkit-shell-closed-support.cjs');
const { CLOSE, LAUNCH, closes, context, held } = require('./toolkit-shell-checks-support.cjs');

const SHARED = context({ after: test.after }); // one repository for every line: each is only read
const put = (line, text) => line.replace(/(?<![\w$-])T(?!\w)/g, () => text);
const ACTS = [line => held(SHARED, put(line, LAUNCH)), line => closes(put(line, CLOSE))];
// One shell of each way, and by turns the next one of the same way for the next line, so that every shell of the shared list is asked.
const WAYS = new Map(); for (const [name, way] of Object.entries(KINDS)) { const key = JSON.stringify(way); WAYS.set(key, [...(WAYS.get(key) || []), name]); }
for (const names of WAYS.values()) test(`a harmless text beside one that is refused alone never frees the line: ${names.join(', ')}`, () => {
  const freed = []; const met = new Set(); let asked = 0; const lists = names.map(name => [...cells({ programs: [name], starts: [''], most: 1 })]); const alone = new Map();
  for (const at of lists[0].keys()) {
    const cell = lists[at % names.length][at]; met.add(cell.program); const ask = ACTS[at % 2];
    for (const check of names.length > 1 ? [ask] : ACTS) {
      const key = `${ACTS.indexOf(check)} ${cell.alone}`; if (!alone.has(key)) alone.set(key, check(cell.alone)); const before = alone.get(key); if (!before.includes('r')) continue;
      const after = check(cell.beside); asked += 1; if ([...before].some((one, reader) => one === 'r' && after[reader] !== 'r' && cell.never[reader] !== 'r')) freed.push(`${before} alone, ${after} beside: ${cell.beside}`);
    }
  }
  assert.ok(asked > lists[0].length / 4, 'the lines were asked'); assert.deepEqual([...met].sort(), [...names].sort()); assert.deepEqual(freed, []);
});
