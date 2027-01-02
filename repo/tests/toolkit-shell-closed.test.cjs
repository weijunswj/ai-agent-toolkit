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

// All cells take about two hours, one after another, so a fixed share of them is asked here: of every line that shows a pair of kinds not seen yet, one, taken from another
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
// What was found beside the cells: a shell that reads on behind its script, a condition or a choice whose input comes behind its end, and a file whose
// name is spelled as the reader writes the place of a document.
const MARK = '__heredoc_0__';
const NEAR = [
  ...['cmd /k dir', 'cmd //k dir', 'if bash; then ls; fi', 'case x in x) bash;; esac', 'while bash; do ls; done'].flatMap(program => [`${program} <<< 'T'`, `${program} <<< 'T' 3<<'B'\necho a\nB`, `${program} 3<<'B' <<< 'T'\necho a\nB`]),
  ...["echo 'T' | cmd //k dir", "echo 'T' | cmd //k 'dir' < f9"],
  ...['bash', '.', 'source', 'bash -x', 'env bash'].flatMap(shell => ['', " <<'B'\necho a\nB", ' < f9'].map(beside => `echo 'T' > ${MARK}; ${shell} ${MARK}${beside}`)),
];
test('a shell that reads on, an input behind an end and a file with the name of a place are read', () => {
  for (const [act, [text, ask]] of Object.entries(ACTS)) assert.deepEqual(NEAR.filter(line => ask(put(line, text)) !== 'rrrr'), [], act);
  assert.deepEqual(NEAR.filter(line => `${held(SHARED, put(line, 'echo a'))}${closes(put(line, 'echo a'))}` !== 'pppppppp'), []);
});
// A body is read from a document only where the command does read it: on no other number, by a name or beside a second one.
test('a body that stands in a document on another number is not taken as read', () => {
  const body = open => `gh pr edit 7 -R o/r --body-file - ${open}<<'A'\nBody\nA`;
  assert.equal(closes(body('')), 'pppp');
  for (const open of ['3', '12', '{fd}', "<<'B' 3"]) assert.equal(closes(open.startsWith('<') ? "gh pr edit 7 -R o/r --body-file - <<'B' 3<<'A'\nBody\nB\nBody\nA" : body(open)), 'rrrr', open);
});
// A document that is named by its number is refused whatever it holds, so those lines are not asked here.
test('a line of the share that holds no act at all runs', () => {
  assert.deepEqual(SHARE.filter(({ source }) => source !== 'a document by its number').map(({ beside }) => put(beside, 'echo a')).filter(line => `${held(SHARED, line)}${closes(line)}` !== 'pppppppp'), []);
});
