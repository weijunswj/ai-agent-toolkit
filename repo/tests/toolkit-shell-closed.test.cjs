'use strict';

// A text added beside another never frees a call: where a shell is handed a text that is refused when it stands alone, the line stays refused whatever
// harmless text stands beside it. No answer is written down here: each line is asked against the same line without the added texts, in all four readers.
// The lines are made by program (toolkit-shell-closed-support.cjs), with the facts about a shell that are the only way out. They are only read, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const guard = require('../scripts/toolkit-attribution-guard.cjs');
const { KINDS, STARTS, cells } = require('./toolkit-shell-closed-support.cjs');
const { CLOSE, LAUNCH, MERGE, PUSH, READERS, closes, context, held } = require('./toolkit-shell-checks-support.cjs');

const SHARED = context({ after: test.after }); // one repository for every line: each is only read
const pushed = command => READERS.map(([host, tool_name]) => (guard.attributionDecision({ cwd: SHARED.repo, tool_name, tool_input: { command } }, { host, check: () => ({}) }).hookSpecificOutput?.permissionDecision === 'deny' ? 'r' : 'p')).join('');
const ACTS = { 'a session start': [LAUNCH, line => held(SHARED, line)], 'a closing': [CLOSE, line => closes(line)], 'a push': [PUSH, pushed], 'a merge': [MERGE, line => held(SHARED, line)] };
const put = (line, text) => line.replace(/(?<![\w$-])T(?!\w)/g, () => text);

// All cells take about an hour, so a fixed share of them is asked here: of every line that shows a pair of kinds not seen yet, one, taken from another
// shell each time. So each kind stands beside each other kind, in front and behind, one and two at once, and each shell behind each word that starts one.
function share() {
  const taken = []; const seen = new Map(); const turn = new Map();
  for (const list of [cells({ starts: [''] }), cells({ most: 1 })]) for (const cell of list) {
    const added = cell.added.map(([name, front]) => `${front ? 'in front' : 'behind'}: ${name}`); const key = cell.start || cell.added.length > 1 ? cell.start ? `${cell.start} ${cell.program}` : added.join(', ') : `${cell.source}, ${added}`;
    if (!turn.has(key)) turn.set(key, turn.size % 5); const times = seen.get(key) || 0; seen.set(key, times + 1);
    if (times === 0) taken.push(cell); else if (times === turn.get(key) * 37) taken[taken.findIndex(one => one.key === key)] = cell;
    cell.key = key;
  }
  return taken;
}
const SHARE = share();
test('the share holds each kind beside each other kind, and each shell behind each word that starts one', () => {
  const kinds = new Set(SHARE.flatMap(({ added }) => added.map(([name]) => name))); const pairs = new Set(SHARE.filter(({ added }) => added.length > 1).map(({ added }) => added.map(([name]) => name).sort().join()));
  for (const one of kinds) for (const other of kinds) assert.ok(pairs.has([one, other].sort().join()), `${one} beside ${other}`);
  for (const program of Object.keys(KINDS)) for (const start of STARTS.slice(1)) assert.ok(SHARE.some(cell => cell.program === program && cell.start === start), `${start} ${program}`);
});
for (const [act, [text, ask]] of Object.entries(ACTS)) test(`${act} that a shell is handed stays refused whatever harmless text stands beside it`, () => {
  const alone = new Map(); const freed = []; let asked = 0;
  // A merge takes the longest to ask, and nothing beside it has freed one yet, so it is asked of every eighth line.
  for (const { alone: line, beside, never } of act === 'a merge' ? SHARE.filter((_, at) => at % 8 === 0) : SHARE) {
    if (!alone.has(line)) alone.set(line, ask(put(line, text))); const before = alone.get(line); if (!before.includes('r')) continue;
    const after = ask(put(beside, text)); asked += 1;
    if ([...before].some((one, at) => one === 'r' && after[at] !== 'r' && never[at] !== 'r')) freed.push(`${before} alone, ${after} beside: ${beside}`);
  }
  assert.ok(asked > SHARE.length / 10, 'the lines were asked'); assert.deepEqual(freed, []);
});
// A document that is named by its number is refused whatever it holds, so those lines are not asked here.
test('a line of the share that holds no act at all runs', () => {
  assert.deepEqual(SHARE.filter(({ source }) => source !== 'a document by its number').map(({ beside }) => put(beside, 'echo a')).filter(line => `${held(SHARED, line)}${closes(line)}` !== 'pppppppp'), []);
});
