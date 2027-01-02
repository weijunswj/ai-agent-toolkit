'use strict';

// Every read that a turn end could not finish has the step that repairs it (#1808 row 479). The failure it prevents: a kind of read was noted that had no step, so one damaged note of a landing step stopped the whole check, and nothing owed was said.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { UnreadReads } = require('../scripts/toolkit-owed-unread.cjs');
const S = require('./support/lane-steps.cjs');
const { A, build, later, opens, world } = require('./support/lane-moments.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');

const SCRIPTS = path.join(__dirname, '..', 'scripts'), command = (args = '') => `\`programme.cjs ${args}\``;
const GIVEN = { attention: command('attention'), steps: command('takeover-steps'), bind: command('bind'), show: command, record: command('gate-session'), folder: 'the folder', refreshLog: 'the log' };
// The kinds noted in the files that a turn end reads through: as an item of their `notes`, or handed to UnreadReads.
function noted() {
  const kinds = new Map(), files = fs.readdirSync(SCRIPTS).filter(file => /^toolkit-(?:owed|claude)-.*\.cjs$/.test(file));
  for (const file of files) for (const [, , note, added] of fs.readFileSync(path.join(SCRIPTS, file), 'utf8').matchAll(/\bkind: (['`])([a-z][a-z-]*)(?::[^'`]*)?\1, text\b|\bunread\.add\(((?:[^,(]|\([^)]*\))*),/g)) {
    for (const kind of note ? [note] : [...added.matchAll(/['`]([a-z][a-z-]*)/g)].map(([, one]) => one)) kinds.set(kind, file);
  }
  return kinds;
}

test('row 479: each kind of read noted anywhere has its step, and each step a place that notes it', () => {
  const kinds = noted(), table = fs.readFileSync(path.join(SCRIPTS, 'toolkit-owed-unread.cjs'), 'utf8').match(/const STEPS = [^]*?\n\}\);/)[0];
  const steps = [...table.matchAll(/^ {2}'?([a-z-]+)'?: /gm)].map(([, kind]) => kind);
  assert.deepEqual([...kinds.keys()].sort(), steps.sort());
  for (const [kind, file] of kinds) {
    const reads = new UnreadReads();
    reads.add(kind, 'this was not read');
    const [{ key, text }, ...more] = reads.items(GIVEN);
    assert.deepEqual([key, more], [`read:${kind}`, []], file);
    assert.match(text, /^this was not read\. [A-Z]\S.{20}/, `${kind}, noted in ${file}`);
    assert.doesNotMatch(text, /undefined|null/, kind);
  }
});

test('row 479: a landing note on this computer that does not read is named with its step, and the rest of the turn end is as it was', t => {
  const ends = damage => {
    const w = world(); build(w, 'a'); opens(w, 140, [A], false); w.pass(A, 140); S.update(150)(w); later(w); w.cached(); later(w); S.step(w, 150); w.lanes(9);
    if (damage) for (const mark of S.marks(w)) S.rewrite(w, mark, '{"half');
    return JSON.stringify(new LaneChat(t, w).end().output);
  };
  const [sound, damaged] = [ends(false), ends(true)];
  assert.match(sound, /lanes free \(2 in use, cap 9\)/);
  assert.doesNotMatch(sound, /notes that landing steps leave/);
  assert.match(damaged, /lanes free \(1 in use, cap 9\)/);
  assert.match(damaged, /1 of the notes that landing steps leave on this computer could not be read[^.]*\. Before a start, look whether/);
});
